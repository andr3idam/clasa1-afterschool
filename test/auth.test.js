'use strict';

const test = require('node:test');
const assert = require('node:assert');
const auth = require('../src/auth');

test('hash + verify parolă', async () => {
  const h = await auth.hashPassword('parola-mea-buna');
  assert.ok(h.startsWith('$2'));
  assert.strictEqual(await auth.verifyPassword('parola-mea-buna', h), true);
  assert.strictEqual(await auth.verifyPassword('alta', h), false);
});

test('token valid, semnătură modificată respinsă', () => {
  const t = auth.sessionToken(7, 60_000, 'secret');
  const p = auth.readToken(t, 'secret');
  assert.strictEqual(p.userId, 7);

  const broken = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
  assert.strictEqual(auth.readToken(broken, 'secret'), null);
  assert.strictEqual(auth.readToken(t, 'alt-secret'), null);
  assert.strictEqual(auth.readToken('', 'secret'), null);
  assert.strictEqual(auth.readToken('1.2', 'secret'), null);
});

test('token expirat respins', () => {
  const t = auth.sessionToken(1, -1000, 'secret');
  assert.strictEqual(auth.readToken(t, 'secret'), null);
});

test('userId invalid respins', () => {
  const t = auth.sessionToken(0, 60_000, 'secret');
  assert.strictEqual(auth.readToken(t, 'secret'), null);
});

test('csrf: token corect trece, altul nu', () => {
  const t = auth.sessionToken(3, 60_000, 'secret');
  const c = auth.csrfFor('secret', t);
  assert.strictEqual(auth.csrfValid('secret', t, c), true);
  assert.strictEqual(auth.csrfValid('secret', t, c + 'x'), false);
  assert.strictEqual(auth.csrfValid('secret', t, ''), false);
});

test('limiter blochează după max încercări și se resetează', () => {
  const l = auth.limiter({ max: 2, windowMs: 60_000 });
  assert.strictEqual(l.check('ip').ok, true);
  assert.strictEqual(l.check('ip').ok, true);
  assert.strictEqual(l.check('ip').ok, false);
  l.reset('ip');
  assert.strictEqual(l.check('ip').ok, true);
});

test('parolă temporară: 8 caractere, fără caractere ambiguie', () => {
  const p = auth.temporaryPassword();
  assert.strictEqual(p.length, 8);
  assert.ok(!/[0o1lI]/.test(p));
});
