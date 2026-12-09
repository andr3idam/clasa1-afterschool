'use strict';

// One identity: paper & ink. The `clasic` theme and its cookie route are gone; dark mode comes from the
// system (colour-scheme), not from a switch.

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

test('one identity: every page is paper', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.match(r.text, /<html lang="ro" data-tema="paper">/);
});

test('the old theme route is gone', async () => {
  const r = await request(await app()).get('/clasa1/tema/clasic');
  assert.strictEqual(r.status, 404);
});

test('no theme switcher in the footer', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.ok(!/comutator-tema/.test(r.text));
  assert.ok(!/\/tema\//.test(r.text));
});
