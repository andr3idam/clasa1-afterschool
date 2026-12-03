'use strict';

const test = require('node:test');
const assert = require('node:assert');
const auth = require('../src/auth');

test('hash + verify parolă', async () => {
  const h = await auth.hashParola('parola-mea-buna');
  assert.ok(h.startsWith('$2'));
  assert.strictEqual(await auth.verificaParola('parola-mea-buna', h), true);
  assert.strictEqual(await auth.verificaParola('alta', h), false);
});

test('token valid, semnătură modificată respinsă', () => {
  const t = auth.tokenSesiune(7, 60_000, 'secret');
  const p = auth.citesteToken(t, 'secret');
  assert.strictEqual(p.userId, 7);

  const stricat = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
  assert.strictEqual(auth.citesteToken(stricat, 'secret'), null);
  assert.strictEqual(auth.citesteToken(t, 'alt-secret'), null);
  assert.strictEqual(auth.citesteToken('', 'secret'), null);
  assert.strictEqual(auth.citesteToken('1.2', 'secret'), null);
});

test('token expirat respins', () => {
  const t = auth.tokenSesiune(1, -1000, 'secret');
  assert.strictEqual(auth.citesteToken(t, 'secret'), null);
});

test('userId invalid respins', () => {
  const t = auth.tokenSesiune(0, 60_000, 'secret');
  assert.strictEqual(auth.citesteToken(t, 'secret'), null);
});

test('csrf: token corect trece, altul nu', () => {
  const t = auth.tokenSesiune(3, 60_000, 'secret');
  const c = auth.csrfPentru('secret', t);
  assert.strictEqual(auth.csrfValid('secret', t, c), true);
  assert.strictEqual(auth.csrfValid('secret', t, c + 'x'), false);
  assert.strictEqual(auth.csrfValid('secret', t, ''), false);
});

test('limiter blochează după max încercări și se resetează', () => {
  const l = auth.limiter({ max: 2, fereastraMs: 60_000 });
  assert.strictEqual(l.verifica('ip').ok, true);
  assert.strictEqual(l.verifica('ip').ok, true);
  assert.strictEqual(l.verifica('ip').ok, false);
  l.reset('ip');
  assert.strictEqual(l.verifica('ip').ok, true);
});

test('parolă temporară: 8 caractere, fără caractere ambiguie', () => {
  const p = auth.parolaTemporara();
  assert.strictEqual(p.length, 8);
  assert.ok(!/[0o1lI]/.test(p));
});
