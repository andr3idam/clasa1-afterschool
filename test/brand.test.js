'use strict';

// The „After School 1C Albinuțe" brand + CSS/JS with a version in the URL (a phone that cached
// an old app.css showed new HTML with the old style).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp, seedTeacher, staticVersion } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);

async function app() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  return createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's' });
}

test('CSS and JS are served with a version in the URL', async () => {
  const p = await request(await app()).get('/login');
  const v = staticVersion();
  assert.match(v, /^[0-9a-f]{8,}$/);
  assert.ok(p.text.includes(`/app.css?v=${v}`), 'app.css cu ?v=');
  assert.ok(p.text.includes(`/app.js?v=${v}`), 'app.js cu ?v=');
});

test('the version changes when the CSS changes', () => {
  const v1 = staticVersion();
  const css = path.join(__dirname, '..', 'public', 'app.css');
  const before = fs.readFileSync(css);
  try {
    fs.appendFileSync(css, '\n/* test */\n');
    assert.notStrictEqual(staticVersion({ fresh: true }), v1);
  } finally {
    fs.writeFileSync(css, before);
  }
});

test('login page: the text brand, without the logo image', async () => {
  const p = await request(await app()).get('/login');
  assert.ok(p.text.includes('After School'));
  assert.ok(p.text.includes('1C'));
  assert.ok(p.text.includes('Albinuțe'));
  assert.ok(!p.text.includes('logo.png'));
});

test('the page title uses the brand', async () => {
  const p = await request(await app()).get('/login');
  assert.match(p.text, /<title>[^<]*Albinuțe[^<]*<\/title>/);
});
