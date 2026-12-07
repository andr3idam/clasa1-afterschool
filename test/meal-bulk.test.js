'use strict';

// „Masă pentru toți" / „Fără masă" din bara de jos a ecranului Azi.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
const DAY = '2026-12-03';

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  for (const n of ['Popescu Ana', 'Ionescu Mihai', 'Stan Luca']) {
    db.prepare("INSERT INTO children(name, active, created_at) VALUES(?, 1, 'x')").run(n);
  }
  d.applyCalendar(db, new Date('2026-12-03T12:00:00Z'));
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  d.writeDay(db, 2, DAY, { present: 0, meal_order: 0 }); // Mihai absent
  return { db, a, csrf };
}
const state = (db) => [1, 2, 3].map((id) => { const z = d.readDay(db, id, DAY); return [z.present, z.meal_order]; });

test('„Masă pentru toți" (formular, text „1"): masă doar la cei prezenți, prezența neschimbată', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '1' });
  assert.strictEqual(r.status, 302);
  assert.deepStrictEqual(state(db), [[1, 1], [0, 0], [1, 1]]);
});

test('„Fără masă" (formular, text „0" — nu trebuie citit ca adevărat): nimeni nu mai are masă', async () => {
  const { db, a, csrf } = await build();
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '1' });
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '0' });
  assert.deepStrictEqual(state(db), [[1, 0], [0, 0], [1, 0]]);
});

test('API-ul JSON face același lucru și întoarce contorul', async () => {
  const { a, csrf } = await build();
  const r = await a.post('/api/azi/bulk').set('x-csrf-token', csrf).send({ date: DAY, meal_order: 1 });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.counter, { presentCount: 2, portions: 2, children: 3 });
});

test('„Toți absenți" rămâne cum era (nu atinge masa prin câmpul nou)', async () => {
  const { db, a, csrf } = await build();
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '1' });
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, present: '0' });
  assert.deepStrictEqual(state(db).map((x) => x[0]), [0, 0, 0]);
});

test('zi blocată din calendar: masa în bloc e refuzată', async () => {
  const { a, csrf } = await build();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: '2026-12-24', meal_order: '1' });
  assert.strictEqual(r.status, 409);
});

test('cerere fără prezent și fără comanda: 400, nimic schimbat', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY });
  assert.strictEqual(r.status, 400);
  assert.deepStrictEqual(state(db), [[1, 0], [0, 0], [1, 0]]);
});

test('bara de jos are butoanele de masă', async () => {
  const { a } = await build();
  const p = await a.get('/azi');
  assert.ok(p.text.includes('Masă pentru toți'));
  assert.ok(p.text.includes('Fără masă pentru toți'));
  assert.match(p.text, /name="meal_order" value="1"/);
  assert.match(p.text, /name="meal_order" value="0"/);
});
