'use strict';

// Marca „After School 1C Albinuțe" + CSS/JS cu versiune în URL (un telefon care ține în cache
// app.css vechi a arătat HTML nou cu stilul vechi).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp, seedInvatatoare, versiuneStatice } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CONFIG = incarcaConfig(null);

async function app() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  return createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's' });
}

test('CSS și JS se servesc cu versiune în URL', async () => {
  const p = await request(await app()).get('/login');
  const v = versiuneStatice();
  assert.match(v, /^[0-9a-f]{8,}$/);
  assert.ok(p.text.includes(`/app.css?v=${v}`), 'app.css cu ?v=');
  assert.ok(p.text.includes(`/app.js?v=${v}`), 'app.js cu ?v=');
});

test('versiunea se schimbă când se schimbă CSS-ul', () => {
  const v1 = versiuneStatice();
  const css = path.join(__dirname, '..', 'public', 'app.css');
  const inainte = fs.readFileSync(css);
  try {
    fs.appendFileSync(css, '\n/* test */\n');
    assert.notStrictEqual(versiuneStatice({ proaspat: true }), v1);
  } finally {
    fs.writeFileSync(css, inainte);
  }
});

test('pagina de intrare: marca text, fără imaginea logo', async () => {
  const p = await request(await app()).get('/login');
  assert.ok(p.text.includes('After School'));
  assert.ok(p.text.includes('1C'));
  assert.ok(p.text.includes('Albinuțe'));
  assert.ok(!p.text.includes('logo.png'));
});

test('titlul paginilor folosește marca', async () => {
  const p = await request(await app()).get('/login');
  assert.match(p.text, /<title>[^<]*Albinuțe[^<]*<\/title>/);
});
