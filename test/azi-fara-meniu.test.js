'use strict';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };

async function intra() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  return a;
}

test('Azi nu mai are meniul zilei', async () => {
  const a = await intra();
  const p = await a.get('/azi');
  assert.strictEqual(p.status, 200);
  assert.ok(!/Meniul zilei|id="meniu"|\/azi\/meniu/.test(p.text));
});

test('Azi are indicatorul de salvare și scriptul cozii', async () => {
  const a = await intra();
  const p = await a.get('/azi');
  assert.ok(p.text.includes('id="stare-salvare"'));
  assert.match(p.text, /coada\.js\?v=/);
});

test('API-ul de meniu nu mai există', async () => {
  const a = await intra();
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  const r = await a.post('/api/meniu').set('x-csrf-token', csrf).send({ data: '2026-12-03', meniu: 'x' });
  assert.strictEqual(r.status, 404);
});
