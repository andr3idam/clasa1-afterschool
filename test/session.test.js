'use strict';

// Cât stă un utilizator logat: 30 de zile pentru ambele roluri, configurabil.
// Politica e „cât mai rar login", nu „cât mai sigur": riscul e acoperit de ieșirea manuală
// și de faptul că orice resetare de parolă / dezactivare invalidează instant sesiunile.
// Durata e glisantă (de la ultima folosire) — vezi test/sesiune-glisanta.test.js.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const DAY = 24 * 3600 * 1000;

function appWith(extra = {}) {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  Object.assign(config, extra);
  const db = openDb(':memory:');
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-04T09:00:00Z') });
  return { app, db };
}

async function maxAgeAfterLogin(extra) {
  const { app, db } = appWith(extra);
  await seedTeacher(db, { ...loadConfig(null), teacher: { username: 'invatatoare', initialPassword: 'parola12345' } });
  const r = await request(app).post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  assert.strictEqual(r.status, 302, 'login reușit');
  const raw = r.headers['set-cookie'].find((c) => c.startsWith('c1sid='));
  assert.ok(raw, 'cookie de sesiune setat');
  const m = /Max-Age=(\d+)/.exec(raw);
  assert.ok(m, 'cookie-ul are Max-Age');
  return Number(m[1]) * 1000;
}

test('învățătoarea rămâne logată 30 de zile (nu 12 ore)', async () => {
  assert.strictEqual(await maxAgeAfterLogin(), 30 * DAY);
});

test('durata se poate schimba din config', async () => {
  assert.strictEqual(await maxAgeAfterLogin({ sessionDays: 7 }), 7 * DAY);
});

test('o valoare absurdă în config e refuzată la pornire', async () => {
  const { loadConfig: load } = require('../src/config');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const f = path.join(os.tmpdir(), 'cfg-' + process.pid + '.json');
  fs.writeFileSync(f, JSON.stringify({ sessionDays: 0 }));
  assert.throws(() => load(f), /sessionDays/);
  fs.unlinkSync(f);
});
