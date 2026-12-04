'use strict';

// Pornirea refuză un SESSION_SECRET lipsă / cunoscut / scurt, iar un cookie stricat nu mai dă 500.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare, parseCookies } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };

function app(opts = {}) {
  const secret = Object.prototype.hasOwnProperty.call(opts, 'secret') ? opts.secret : 's';
  const db = openDb(':memory:');
  const vechi = process.env.NODE_ENV;
  if (opts.env === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = opts.env;
  try {
    return createApp({ db, config: CONFIG, basePath: '', sessionSecret: secret, clock: () => new Date('2026-12-03T12:00:00Z') });
  } finally {
    if (vechi === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = vechi;
  }
}

test('fără SESSION_SECRET aplicația nu pornește', () => {
  assert.throws(() => app({ secret: undefined }), /SESSION_SECRET lipsește/);
  assert.throws(() => app({ secret: '' }), /SESSION_SECRET lipsește/);
});

test('valoarea implicită din repo nu e acceptată (oricine a citit codul și-ar fabrica sesiunea)', () => {
  assert.throws(() => app({ secret: 'dev-secret-schimba-ma' }), /valoarea implicită din repo/);
});

test('în producție secretul trebuie să aibă minim 32 de caractere', () => {
  assert.throws(() => app({ secret: 'secret-scurt', env: 'production' }), /minim 32/);
  assert.doesNotThrow(() => app({ secret: 'x'.repeat(32), env: 'production' }));
});

test('în dezvoltare/teste un secret scurt e acceptat (suita nu cere openssl)', () => {
  assert.doesNotThrow(() => app({ secret: 's', env: 'test' }));
});

test('un cookie cu % invalid nu mai aruncă: se ignoră', () => {
  assert.deepStrictEqual(parseCookies('c1tema=%'), {});
  assert.deepStrictEqual(parseCookies('a=1; c1tema=%; b=%E0%A4%A'), { a: '1' });
  assert.deepStrictEqual(parseCookies('c1tema=clasic'), { c1tema: 'clasic' });
});

test('GET cu cookie stricat răspunde 200, nu 500 (telefonul nu rămâne blocat)', async () => {
  const a = app();
  const r = await request(a).get('/login').set('Cookie', 'c1tema=%');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /Intrare/);
});

test('cookie-ul de temă valid e în continuare citit', async () => {
  const a = app();
  const r = await request(a).get('/login').set('Cookie', 'c1tema=clasic');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /data-tema="clasic"/);
});
