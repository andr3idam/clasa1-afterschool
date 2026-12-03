'use strict';

// Bara de jos de pe Azi: toate cele 5 acțiuni pe un singur rând.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };

test('bara de jos: un singur rând cu 5 acțiuni, fiecare un POST către aceeași rută', async () => {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const t = (await a.get('/azi')).text;
  const bara = t.match(/<div class="baralipita">[\s\S]*?<div class="contor">/)[0];
  assert.strictEqual((bara.match(/class="rand-butoane/g) || []).length, 1, 'un singur rând');
  const campuri = [...bara.matchAll(/name="(prezent|comanda|scoala)" value="(\d)"/g)].map((m) => m[1] + '=' + m[2]);
  assert.deepStrictEqual(campuri, ['prezent=1', 'prezent=0', 'comanda=1', 'comanda=0', 'scoala=0']);
  // fiecare buton are un nume complet pentru cititoare de ecran, chiar dacă eticheta vizibilă e scurtă
  const etichete = [...bara.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(etichete, ['Toți prezenți', 'Toți absenți', 'Masă pentru toți', 'Fără masă pentru toți', 'Zi liberă']);
});
