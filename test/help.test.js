'use strict';

// „Cum se folosește": pagina de ajutor, link în meniul de sub nume (deasupra ieșirii) și în subsol.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CLOCK = () => new Date('2026-12-04T12:00:00Z');

async function makeWorld() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  const db = openDb(':memory:');
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare(
    "INSERT INTO users(username, password_hash, name, role, child_id, state, created_at) VALUES('popescu',?, 'Popescu Ana', 'parent', 1, 'active', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  return { app };
}

test('învățătoarea vede pagina de ajutor, cu pașii pe ecrane', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const r = await a.get('/ajutor');
  assert.strictEqual(r.status, 200);
  for (const word of ['Azi', 'Luna', 'Facturi', 'Plăți', 'Copii', 'Cum se folosește']) {
    assert.ok(r.text.includes(word), 'pagina pomenește ' + word);
  }
  assert.match(r.text, /se consideră toți prezenți/);
});

test('și părintele are acces la ajutor', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/ajutor');
  assert.strictEqual(r.status, 200);
});

test('fără sesiune, ajutorul duce la login', async () => {
  const { app } = await makeWorld();
  const r = await request(app).get('/ajutor');
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/login/);
});

test('linkul e doar în meniul de sub nume, nu și în subsol', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await a.get('/azi');
  assert.ok(!/Cum se folosește/.test(page.text), 'subsolul nu mai are linkul');
  const js = await request(app).get('/app.js');
  assert.match(js.text, /'\/ajutor'/, 'meniul construit în JS duce la /ajutor');
  assert.match(js.text, /Cum se folosește/, 'meniul are intrarea „Cum se folosește"');
});
