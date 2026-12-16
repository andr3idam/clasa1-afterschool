'use strict';

// Three themes: „teracota" (default), „albinute" (honey) and „clasic" (the old, blue one). The choice is kept in a cookie.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);

async function app() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  return createApp({ db, config: CONFIG, basePath: '/clasa1', sessionSecret: 's' });
}

test('implicit: tema teracota', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.match(r.text, /<html lang="ro" data-tema="teracota">/);
});

test('/tema/clasic sets the cookie and returns to the page it came from', async () => {
  const a = request.agent(await app());
  const r = await a.get('/clasa1/tema/clasic?inapoi=/clasa1/inregistrare');
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/clasa1/inregistrare');
  assert.match(r.headers['set-cookie'].join(';'), /c1tema=clasic/);
  const p = await a.get('/clasa1/login');
  assert.match(p.text, /data-tema="clasic"/);
});

test('an unknown theme is ignored', async () => {
  const r = await request(await app())
    .get('/clasa1/login')
    .set('Cookie', 'c1tema=<script>');
  assert.match(r.text, /data-tema="teracota"/);
  const t = await request(await app()).get('/clasa1/tema/hacker');
  assert.strictEqual(t.status, 404);
});

test('the return cannot lead outside the app', async () => {
  const a = await app();
  for (const bad of ['https://rau.example/', '//rau.example/x', '/altceva', '/clasa1//rau.example']) {
    const r = await request(a).get('/clasa1/tema/clasic?inapoi=' + encodeURIComponent(bad));
    assert.strictEqual(r.headers.location, '/clasa1/', bad);
  }
});

test('every page has the theme switcher with all three themes', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.ok(r.text.includes('/clasa1/tema/teracota'));
  assert.ok(r.text.includes('/clasa1/tema/clasic'));
  assert.ok(r.text.includes('/clasa1/tema/albinute'));
});

test('the honey theme is still reachable and keeps its cookie', async () => {
  const a = request.agent(await app());
  const r = await a.get('/clasa1/tema/albinute?inapoi=/clasa1/login');
  assert.strictEqual(r.status, 302);
  const p = await a.get('/clasa1/login');
  assert.match(p.text, /data-tema="albinute"/);
});
