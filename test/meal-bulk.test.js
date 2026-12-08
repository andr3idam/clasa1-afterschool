'use strict';

// „Masă pentru toți" / „Fără masă" from the bottom bar of the Today screen.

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
const state = (db) =>
  [1, 2, 3].map((id) => {
    const z = d.readDay(db, id, DAY);
    return [z.present, z.meal_order];
  });

test('„Masă pentru toți" (form, text „1"): meal only for those present, attendance unchanged', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '1' });
  assert.strictEqual(r.status, 302);
  assert.deepStrictEqual(state(db), [
    [1, 1],
    [0, 0],
    [1, 1],
  ]);
});

test('„Fără masă" (form, text „0" — must not be read as true): nobody has a meal anymore', async () => {
  const { db, a, csrf } = await build();
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '1' });
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '0' });
  assert.deepStrictEqual(state(db), [
    [1, 0],
    [0, 0],
    [1, 0],
  ]);
});

test('the JSON API does the same thing and returns the counter', async () => {
  const { a, csrf } = await build();
  const r = await a.post('/api/azi/bulk').set('x-csrf-token', csrf).send({ date: DAY, meal_order: 1 });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.counter, { presentCount: 2, portions: 2, children: 3 });
});

test('„Toți absenți" stays as it was (does not touch the meal through the new field)', async () => {
  const { db, a, csrf } = await build();
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, meal_order: '1' });
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY, present: '0' });
  assert.deepStrictEqual(
    state(db).map((x) => x[0]),
    [0, 0, 0]
  );
});

test('day blocked by the calendar: bulk meal is refused', async () => {
  const { a, csrf } = await build();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: '2026-12-24', meal_order: '1' });
  assert.strictEqual(r.status, 409);
});

test('request without present and without order: 400, nothing changed', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, date: DAY });
  assert.strictEqual(r.status, 400);
  assert.deepStrictEqual(state(db), [
    [1, 0],
    [0, 0],
    [1, 0],
  ]);
});

test('the bottom bar has the meal buttons', async () => {
  const { a } = await build();
  const p = await a.get('/azi');
  assert.ok(p.text.includes('Masă pentru toți'));
  assert.ok(p.text.includes('Fără masă pentru toți'));
  assert.match(p.text, /name="meal_order" value="1"/);
  assert.match(p.text, /name="meal_order" value="0"/);
});
