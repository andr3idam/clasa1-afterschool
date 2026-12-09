'use strict';

// Startup refuses a missing / known / short SESSION_SECRET, and a broken cookie no longer gives 500.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, parseCookies } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };

function app(opts = {}) {
  const secret = Object.prototype.hasOwnProperty.call(opts, 'secret') ? opts.secret : 's';
  const db = openDb(':memory:');
  const old = process.env.NODE_ENV;
  if (opts.env === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = opts.env;
  try {
    return createApp({ db, config: CONFIG, basePath: '', sessionSecret: secret, clock: () => new Date('2026-12-03T12:00:00Z') });
  } finally {
    if (old === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = old;
  }
}

test('without SESSION_SECRET the app does not start', () => {
  assert.throws(() => app({ secret: undefined }), /SESSION_SECRET lipsește/);
  assert.throws(() => app({ secret: '' }), /SESSION_SECRET lipsește/);
});

test('the default value from the repo is not accepted (anyone who read the code could forge a session)', () => {
  assert.throws(() => app({ secret: 'dev-secret-schimba-ma' }), /valoarea implicită din repo/);
});

test('in production the secret must have at least 32 characters', () => {
  assert.throws(() => app({ secret: 'secret-scurt', env: 'production' }), /minim 32/);
  assert.doesNotThrow(() => app({ secret: 'x'.repeat(32), env: 'production' }));
});

test('in development/tests a short secret is accepted (the suite does not need openssl)', () => {
  assert.doesNotThrow(() => app({ secret: 's', env: 'test' }));
});

test('a cookie with an invalid % no longer throws: it is ignored', () => {
  assert.deepStrictEqual(parseCookies('c1tema=%'), {});
  assert.deepStrictEqual(parseCookies('a=1; c1tema=%; b=%E0%A4%A'), { a: '1' });
  assert.deepStrictEqual(parseCookies('c1tema=clasic'), { c1tema: 'clasic' });
});

test('GET with a broken cookie answers 200, not 500 (the phone does not stay stuck)', async () => {
  const a = app();
  const r = await request(a).get('/login').set('Cookie', 'c1tema=%');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /Intrare/);
});

test('an unknown theme cookie cannot change the identity', async () => {
  const a = app();
  const r = await request(a).get('/login').set('Cookie', 'c1tema=clasic');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /data-tema="paper"/);
});
