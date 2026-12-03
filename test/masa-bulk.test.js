'use strict';

// „Masă pentru toți" / „Fără masă" din bara de jos a ecranului Azi.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
const ZI = '2026-12-03';

async function construieste() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  for (const n of ['Popescu Ana', 'Ionescu Mihai', 'Stan Luca']) {
    db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES(?, 1, 'x')").run(n);
  }
  d.aplicaCalendar(db, new Date('2026-12-03T12:00:00Z'));
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  d.scrieZi(db, 2, ZI, { prezent: 0, comanda: 0 }); // Mihai absent
  return { db, a, csrf };
}
const stare = (db) => [1, 2, 3].map((id) => { const z = d.citesteZi(db, id, ZI); return [z.prezent, z.comanda]; });

test('„Masă pentru toți" (formular, text „1"): masă doar la cei prezenți, prezența neschimbată', async () => {
  const { db, a, csrf } = await construieste();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: ZI, comanda: '1' });
  assert.strictEqual(r.status, 302);
  assert.deepStrictEqual(stare(db), [[1, 1], [0, 0], [1, 1]]);
});

test('„Fără masă" (formular, text „0" — nu trebuie citit ca adevărat): nimeni nu mai are masă', async () => {
  const { db, a, csrf } = await construieste();
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: ZI, comanda: '1' });
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: ZI, comanda: '0' });
  assert.deepStrictEqual(stare(db), [[1, 0], [0, 0], [1, 0]]);
});

test('API-ul JSON face același lucru și întoarce contorul', async () => {
  const { a, csrf } = await construieste();
  const r = await a.post('/api/azi/bulk').set('x-csrf-token', csrf).send({ data: ZI, comanda: 1 });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.contor, { prezenti: 2, portii: 2, copii: 3 });
});

test('„Toți absenți" rămâne cum era (nu atinge masa prin câmpul nou)', async () => {
  const { db, a, csrf } = await construieste();
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: ZI, comanda: '1' });
  await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: ZI, prezent: '0' });
  assert.deepStrictEqual(stare(db).map((x) => x[0]), [0, 0, 0]);
});

test('zi blocată din calendar: masa în bloc e refuzată', async () => {
  const { a, csrf } = await construieste();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: '2026-12-24', comanda: '1' });
  assert.strictEqual(r.status, 409);
});

test('cerere fără prezent și fără comanda: 400, nimic schimbat', async () => {
  const { db, a, csrf } = await construieste();
  const r = await a.post('/azi/bulk').type('form').send({ _csrf: csrf, data: ZI });
  assert.strictEqual(r.status, 400);
  assert.deepStrictEqual(stare(db), [[1, 0], [0, 0], [1, 0]]);
});

test('bara de jos are butoanele de masă', async () => {
  const { a } = await construieste();
  const p = await a.get('/azi');
  assert.ok(p.text.includes('Masă pentru toți'));
  assert.ok(p.text.includes('Fără masă pentru toți'));
  assert.match(p.text, /name="comanda" value="1"/);
  assert.match(p.text, /name="comanda" value="0"/);
});
