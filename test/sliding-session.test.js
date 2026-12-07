'use strict';

// Sesiune glisantă: 30 de zile de la ULTIMA folosire (config.zileSesiune), nu de la login.
// Tokenul e re-semnat cel mult o dată pe oră; în același interval, cererile primesc exact
// același token, ca să nu se calce pe cookie una alteia.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const auth = require('../src/auth');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const SECRET = 's';

async function makeWorld({ sessionDays } = {}) {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  if (sessionDays) config.sessionDays = sessionDays;
  const db = openDb(':memory:');
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  const clock = { now: Date.parse('2026-12-04T09:10:00Z') };
  const app = createApp({
    db,
    config,
    basePath: '',
    sessionSecret: SECRET,
    clock: () => new Date(clock.now),
  });
  const user = db.prepare('SELECT * FROM users WHERE role = ?').get('teacher');
  return { app, db, clock, user };
}

/** Cookie-ul unei sesiuni emise `varstaMs` în urmă (în trecut). */
function oldCookie(user, now, ageMs, ttl = 30 * DAY) {
  const issued = now - ageMs;
  return 'c1sid=' + auth.sessionToken(user.id, ttl, SECRET, user.session_version || 0, 0, issued);
}

function newToken(r) {
  const c = (r.headers['set-cookie'] || []).find((x) => x.startsWith('c1sid='));
  return c ? c.split(';')[0].slice('c1sid='.length) : null;
}

test('o sesiune proaspătă nu rescrie cookie-ul la fiecare cerere', async () => {
  const { app, clock, user } = await makeWorld();
  const r = await request(app).get('/azi').set('Cookie', oldCookie(user, clock.now, 0));
  assert.strictEqual(r.status, 200);
  assert.strictEqual(newToken(r), null, 'nu are rost Set-Cookie dacă mai are 30 de zile');
});

test('după o oră de folosire, sesiunea se prelungește la 30 de zile din momentul cererii', async () => {
  const { app, clock, user } = await makeWorld();
  const r = await request(app).get('/azi').set('Cookie', oldCookie(user, clock.now, 2 * HOUR));
  assert.strictEqual(r.status, 200);
  const fresh = newToken(r);
  assert.ok(fresh, 'cookie-ul e rescris');
  const p = auth.readToken(fresh, SECRET, clock.now);
  assert.ok(p, 'tokenul nou e valid');
  const remaining = p.exp - clock.now;
  assert.ok(remaining > 30 * DAY - HOUR && remaining <= 30 * DAY + HOUR, `expiră peste ~30 de zile (are ${remaining / DAY})`);
});

test('30 de zile de la ultima folosire: 29 de zile de inactivitate nu te scot', async () => {
  const { app, clock, user } = await makeWorld();
  clock.now += 29 * DAY;
  const r = await request(app).get('/azi').set('Cookie', oldCookie(user, clock.now, 29 * DAY));
  assert.strictEqual(r.status, 200, 'încă logat');
  const p = auth.readToken(newToken(r), SECRET, clock.now);
  assert.ok(p && p.exp - clock.now > 29 * DAY, 'și i se mai dau 30 de zile de la acum');
});

test('31 de zile fără nicio cerere: sesiunea a căzut, te duce la login', async () => {
  const { app, clock, user } = await makeWorld();
  clock.now += 31 * DAY;
  const r = await request(app).get('/azi').set('Cookie', oldCookie(user, clock.now, 31 * DAY));
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/login/);
});

test('două cereri în același interval primesc același token (nu se calcă pe cookie)', async () => {
  const { app, clock, user } = await makeWorld();
  const c = oldCookie(user, clock.now, 3 * HOUR);
  const a = await request(app).get('/azi').set('Cookie', c);
  const b = await request(app).get('/azi').set('Cookie', c);
  assert.strictEqual(newToken(a), newToken(b));
});

test('reînnoirea nu strică CSRF-ul cererii în curs: POST-ul vechi trece, apoi merge cu tokenul nou', async () => {
  const { app, clock, user } = await makeWorld();
  const old = oldCookie(user, clock.now, 3 * HOUR);
  const oldCsrf = auth.csrfFor(SECRET, old.slice('c1sid='.length));
  const r1 = await request(app)
    .post('/api/prezenta')
    .set('Cookie', old)
    .set('x-csrf-token', oldCsrf)
    .send({ child_id: 1, date: '2026-12-04', present: 1 });
  assert.ok(r1.status !== 403 && r1.status < 500, 'POST-ul cu tokenul vechi nu e respins de reînnoire');

  const fresh = newToken(r1);
  assert.ok(fresh, 'răspunsul aduce tokenul reînnoit');
  const newCsrf = auth.csrfFor(SECRET, fresh);
  const r2 = await request(app)
    .post('/api/prezenta')
    .set('Cookie', 'c1sid=' + fresh)
    .set('x-csrf-token', newCsrf)
    .send({ child_id: 1, date: '2026-12-04', present: 1 });
  assert.ok(r2.status !== 403 && r2.status < 500, 'tokenul nou e acceptat');
});
