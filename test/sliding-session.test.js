'use strict';

// Sliding session: 30 days from the LAST use (config.sessionDays), not from login.
// The token is re-signed at most once an hour; within the same interval, requests get exactly
// the same token, so they do not overwrite each other's cookie.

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

/** The cookie of a session issued `ageMs` ago (in the past). */
function oldCookie(user, now, ageMs, ttl = 30 * DAY) {
  const issued = now - ageMs;
  return 'c1sid=' + auth.sessionToken(user.id, ttl, SECRET, user.session_version || 0, 0, issued);
}

function newToken(r) {
  const c = (r.headers['set-cookie'] || []).find((x) => x.startsWith('c1sid='));
  return c ? c.split(';')[0].slice('c1sid='.length) : null;
}

test('a fresh session does not rewrite the cookie on every request', async () => {
  const { app, clock, user } = await makeWorld();
  const r = await request(app)
    .get('/azi')
    .set('Cookie', oldCookie(user, clock.now, 0));
  assert.strictEqual(r.status, 200);
  assert.strictEqual(newToken(r), null, 'no point in Set-Cookie if it still has 30 days');
});

test('after an hour of use, the session is extended to 30 days from the moment of the request', async () => {
  const { app, clock, user } = await makeWorld();
  const r = await request(app)
    .get('/azi')
    .set('Cookie', oldCookie(user, clock.now, 2 * HOUR));
  assert.strictEqual(r.status, 200);
  const fresh = newToken(r);
  assert.ok(fresh, 'cookie-ul e rescris');
  const p = auth.readToken(fresh, SECRET, clock.now);
  assert.ok(p, 'tokenul nou e valid');
  const remaining = p.exp - clock.now;
  assert.ok(remaining > 30 * DAY - HOUR && remaining <= 30 * DAY + HOUR, `expires in ~30 days (has ${remaining / DAY})`);
});

test('30 days from the last use: 29 days of inactivity do not log you out', async () => {
  const { app, clock, user } = await makeWorld();
  clock.now += 29 * DAY;
  const r = await request(app)
    .get('/azi')
    .set('Cookie', oldCookie(user, clock.now, 29 * DAY));
  assert.strictEqual(r.status, 200, 'still logged in');
  const p = auth.readToken(newToken(r), SECRET, clock.now);
  assert.ok(p && p.exp - clock.now > 29 * DAY, 'and it gets another 30 days from now');
});

test('31 days without any request: the session expired, it takes you to login', async () => {
  const { app, clock, user } = await makeWorld();
  clock.now += 31 * DAY;
  const r = await request(app)
    .get('/azi')
    .set('Cookie', oldCookie(user, clock.now, 31 * DAY));
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/login/);
});

test('two requests in the same interval get the same token (they do not overwrite the cookie)', async () => {
  const { app, clock, user } = await makeWorld();
  const c = oldCookie(user, clock.now, 3 * HOUR);
  const a = await request(app).get('/azi').set('Cookie', c);
  const b = await request(app).get('/azi').set('Cookie', c);
  assert.strictEqual(newToken(a), newToken(b));
});

test('renewal does not break the CSRF of the request in flight: the old POST passes, then it works with the new token', async () => {
  const { app, clock, user } = await makeWorld();
  const old = oldCookie(user, clock.now, 3 * HOUR);
  const oldCsrf = auth.csrfFor(SECRET, old.slice('c1sid='.length));
  const r1 = await request(app)
    .post('/api/prezenta')
    .set('Cookie', old)
    .set('x-csrf-token', oldCsrf)
    .send({ child_id: 1, date: '2026-12-04', present: 1 });
  assert.ok(r1.status !== 403 && r1.status < 500, 'the POST with the old token is not rejected by the renewal');

  const fresh = newToken(r1);
  assert.ok(fresh, 'the response brings the renewed token');
  const newCsrf = auth.csrfFor(SECRET, fresh);
  const r2 = await request(app)
    .post('/api/prezenta')
    .set('Cookie', 'c1sid=' + fresh)
    .set('x-csrf-token', newCsrf)
    .send({ child_id: 1, date: '2026-12-04', present: 1 });
  assert.ok(r2.status !== 403 && r2.status < 500, 'tokenul nou e acceptat');
});
