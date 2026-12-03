'use strict';

// Două teme: „albinute" (implicită) și „clasic" (cea veche, albastră). Alegerea stă într-un cookie.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CONFIG = incarcaConfig(null);

async function app() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  return createApp({ db, config: CONFIG, basePath: '/clasa1', sessionSecret: 's' });
}

test('implicit: tema albinute', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.match(r.text, /<html lang="ro" data-tema="albinute">/);
});

test('/tema/clasic pune cookie-ul și se întoarce la pagina de unde a venit', async () => {
  const a = request.agent(await app());
  const r = await a.get('/clasa1/tema/clasic?inapoi=/clasa1/inregistrare');
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/clasa1/inregistrare');
  assert.match(r.headers['set-cookie'].join(';'), /c1tema=clasic/);
  const p = await a.get('/clasa1/login');
  assert.match(p.text, /data-tema="clasic"/);
});

test('o temă necunoscută e ignorată', async () => {
  const r = await request(await app()).get('/clasa1/login').set('Cookie', 'c1tema=<script>');
  assert.match(r.text, /data-tema="albinute"/);
  const t = await request(await app()).get('/clasa1/tema/hacker');
  assert.strictEqual(t.status, 404);
});

test('întoarcerea nu poate duce în afara aplicației', async () => {
  const a = await app();
  for (const rau of ['https://rau.example/', '//rau.example/x', '/altceva', '/clasa1//rau.example']) {
    const r = await request(a).get('/clasa1/tema/clasic?inapoi=' + encodeURIComponent(rau));
    assert.strictEqual(r.headers.location, '/clasa1/', rau);
  }
});

test('fiecare pagină are comutatorul de temă', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.ok(r.text.includes('/clasa1/tema/clasic'));
  assert.ok(r.text.includes('/clasa1/tema/albinute'));
});
