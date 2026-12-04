'use strict';

// „Cum se folosește": pagina de ajutor, link în meniul de sub nume (deasupra ieșirii) și în subsol.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CLOCK = () => new Date('2026-12-04T12:00:00Z');

async function lume() {
  const config = incarcaConfig(null);
  config.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
  const db = openDb(':memory:');
  await seedInvatatoare(db, config);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare(
    "INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la) VALUES('popescu',?, 'Popescu Ana', 'parinte', 1, 'activ', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  return { app };
}

test('învățătoarea vede pagina de ajutor, cu pașii pe ecrane', async () => {
  const { app } = await lume();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const r = await a.get('/ajutor');
  assert.strictEqual(r.status, 200);
  for (const cuvant of ['Azi', 'Luna', 'Facturi', 'Plăți', 'Copii', 'Cum se folosește']) {
    assert.ok(r.text.includes(cuvant), 'pagina pomenește ' + cuvant);
  }
  assert.match(r.text, /se consideră toți prezenți/);
});

test('și părintele are acces la ajutor', async () => {
  const { app } = await lume();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const r = await a.get('/ajutor');
  assert.strictEqual(r.status, 200);
});

test('fără sesiune, ajutorul duce la login', async () => {
  const { app } = await lume();
  const r = await request(app).get('/ajutor');
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/login/);
});

test('linkul e doar în meniul de sub nume, nu și în subsol', async () => {
  const { app } = await lume();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const pagina = await a.get('/azi');
  assert.ok(!/Cum se folosește/.test(pagina.text), 'subsolul nu mai are linkul');
  const js = await request(app).get('/app.js');
  assert.match(js.text, /'\/ajutor'/, 'meniul construit în JS duce la /ajutor');
  assert.match(js.text, /Cum se folosește/, 'meniul are intrarea „Cum se folosește"');
});
