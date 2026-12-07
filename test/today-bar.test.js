'use strict';

// Bara de jos de pe Azi: toate cele 5 acțiuni pe un singur rând.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };

test('bara de jos: un singur rând cu 5 acțiuni, fiecare un POST către aceeași rută', async () => {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const t = (await a.get('/azi')).text;
  const bar = t.match(/<div class="baralipita">[\s\S]*?<div class="contor">/)[0];
  assert.strictEqual((bar.match(/class="rand-butoane/g) || []).length, 1, 'un singur rând');
  const fields = [...bar.matchAll(/name="(present|meal_order|school)" value="(\d)"/g)].map((m) => m[1] + '=' + m[2]);
  assert.deepStrictEqual(fields, ['present=1', 'present=0', 'meal_order=1', 'meal_order=0', 'school=0']);
  // fiecare buton are un nume complet pentru cititoare de ecran, chiar dacă eticheta vizibilă e scurtă
  const labels = [...bar.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(labels, ['Toți prezenți', 'Toți absenți', 'Masă pentru toți', 'Fără masă pentru toți', 'Zi liberă']);
});
