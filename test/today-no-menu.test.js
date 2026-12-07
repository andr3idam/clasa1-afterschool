'use strict';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };

async function enterAs() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return a;
}

test('Azi no longer has the day menu', async () => {
  const a = await enterAs();
  const p = await a.get('/azi');
  assert.strictEqual(p.status, 200);
  assert.ok(!/Meniul zilei|id="meniu"|\/azi\/meniu/.test(p.text));
});

test('Azi has the save indicator and the queue script', async () => {
  const a = await enterAs();
  const p = await a.get('/azi');
  assert.ok(p.text.includes('id="stare-salvare"'));
  assert.match(p.text, /coada\.js\?v=/);
});

test('the menu API no longer exists', async () => {
  const a = await enterAs();
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  const r = await a.post('/api/meniu').set('x-csrf-token', csrf).send({ date: '2026-12-03', menu: 'x' });
  assert.strictEqual(r.status, 404);
});
