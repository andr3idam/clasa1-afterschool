'use strict';

// Fixes from the security review (2026-12-03):
// 1. the temporary password blocks every screen until it is changed
// 2. changing / resetting the password and deactivation drop the old sessions
// 3. no invoices are created for future months or for before the class started
// 4. a form with an expired session does not receive raw JSON

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const auth = require('../src/auth');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
CONFIG.afterschoolDayRate = 30;
CONFIG.mealPriceDay = 20;
CONFIG.firstMonth = '2026-09';
const CLOCK = () => new Date('2026-12-03T12:00:00Z');

async function build({ temporary = false, parents = [] } = {}) {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  if (!temporary) db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  for (const p of parents) {
    db.prepare(
      `INSERT INTO users(username, password_hash, name, role, child_id, collector, state, temporary_password, created_at)
       VALUES(?,?,?,?,?,?,?,?,?)`
    ).run(
      p.username,
      await auth.hashPassword(p.password),
      p.username,
      'parent',
      1,
      p.collector ? 1 : 0,
      'active',
      p.temporary ? 1 : 0,
      'x'
    );
  }
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 'test-secret', clock: CLOCK });
  return { db, app };
}

async function enterAs(agent, username = 'invatatoare', password = 'parola12345') {
  return agent.post('/login').type('form').send({ username, password });
}

function cookieFrom(res) {
  return (res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
}

async function csrfFrom(agent, filePath) {
  const p = await agent.get(filePath);
  const m = p.text.match(/data-csrf="([^"]+)"/) || p.text.match(/name="_csrf" value="([^"]+)"/);
  return m ? m[1] : '';
}

// ---------- 1. temporary password ----------

test('temporary password: every screen leads to /schimba-parola', async () => {
  const { app } = await build({ temporary: true });
  const a = request.agent(app);
  await enterAs(a);
  const r = await a.get('/azi');
  assert.strictEqual(r.status, 302);
  assert.ok(r.headers.location.endsWith('/schimba-parola'));
  assert.strictEqual((await a.get('/schimba-parola')).status, 200);
});

test('temporary password: the API refuses with 403 until it is changed', async () => {
  const { app } = await build({ temporary: true });
  const a = request.agent(app);
  await enterAs(a);
  const csrf = await csrfFrom(a, '/schimba-parola');
  assert.ok(csrf, 'formularul de schimbare are csrf');
  const r = await a.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.body.error, 'schimba-parola');
});

test('temporary password: after the change, the screens open', async () => {
  const { app } = await build({ temporary: true });
  const a = request.agent(app);
  await enterAs(a);
  const csrf = await csrfFrom(a, '/schimba-parola');
  const s = await a.post('/schimba-parola').type('form').send({ _csrf: csrf, password: 'parolanoua1', password2: 'parolanoua1' });
  assert.strictEqual(s.status, 302);
  assert.strictEqual((await a.get('/azi')).status, 200);
});

// ---------- 2. sesiuni revocate ----------

test('changing the password drops the old sessions, but not the current one', async () => {
  const { app } = await build();
  const a = request.agent(app);
  const old = cookieFrom(await enterAs(a));
  const csrf = await csrfFrom(a, '/azi');
  await a.post('/schimba-parola').type('form').send({ _csrf: csrf, password: 'parolanoua1', password2: 'parolanoua1' });
  const r = await request(app).get('/azi').set('Cookie', old);
  assert.strictEqual(r.status, 302, 'cookie-ul vechi nu mai e valid');
  assert.ok(r.headers.location.endsWith('/login'));
  assert.strictEqual((await a.get('/azi')).status, 200, 'whoever changed the password stays in');
});

test('a password reset by the teacher logs the parent out of the old phone', async () => {
  const { db, app } = await build({ parents: [{ username: 'popescu', password: 'parola12345' }] });
  const p = request.agent(app);
  const old = cookieFrom(await enterAs(p, 'popescu'));
  assert.strictEqual((await request(app).get('/parinte').set('Cookie', old)).status, 200);

  const teacherAgent = request.agent(app);
  await enterAs(teacherAgent);
  const csrf = await csrfFrom(teacherAgent, '/azi');
  const id = db.prepare("SELECT id FROM users WHERE username = 'popescu'").get().id;
  const reset = await teacherAgent.post('/api/utilizator/reset-parola').set('x-csrf-token', csrf).send({ id });
  assert.strictEqual(reset.status, 200);

  const r = await request(app).get('/parinte').set('Cookie', old);
  assert.strictEqual(r.status, 302);
  assert.ok(r.headers.location.endsWith('/login'));
});

test('an account deactivated and then reactivated does not regain its old sessions', async () => {
  const { db, app } = await build({ parents: [{ username: 'popescu', password: 'parola12345' }] });
  const old = cookieFrom(await enterAs(request.agent(app), 'popescu'));
  const teacherAgent = request.agent(app);
  await enterAs(teacherAgent);
  const csrf = await csrfFrom(teacherAgent, '/azi');
  const id = db.prepare("SELECT id FROM users WHERE username = 'popescu'").get().id;
  await teacherAgent.post('/api/utilizator/stare').set('x-csrf-token', csrf).send({ id, state: 'disabled' });
  await teacherAgent.post('/api/utilizator/stare').set('x-csrf-token', csrf).send({ id, state: 'active' });
  const r = await request(app).get('/parinte').set('Cookie', old);
  assert.strictEqual(r.status, 302);
});

test('tokens issued before the fix (without a version) stay valid until the first change', async () => {
  const { db, app } = await build();
  const id = db.prepare("SELECT id FROM users WHERE username = 'invatatoare'").get().id;
  const exp = Date.now() + 3600_000;
  const crypto = require('crypto');
  const base = `${id}.${exp}`;
  const sig = crypto.createHmac('sha256', 'test-secret').update(base).digest('base64url');
  const r = await request(app).get('/azi').set('Cookie', `c1sid=${base}.${sig}`);
  assert.strictEqual(r.status, 200);
});

// ---------- 3. months outside the range ----------

test('the Plăți screen on a future month does not create invoices', async () => {
  const { db, app } = await build();
  const a = request.agent(app);
  await enterAs(a);
  const r = await a.get('/plati?luna=2031-05');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE month = '2031-05'").get().n, 0);
});

test('the Plăți screen on a month before the class does not create invoices', async () => {
  const { db, app } = await build();
  const a = request.agent(app);
  await enterAs(a);
  await a.get('/plati?luna=2026-04');
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE month = '2026-04'").get().n, 0);
});

test('the collector report on a future month does not create invoices', async () => {
  const { db, app } = await build({ parents: [{ username: 'colector', password: 'parola12345', collector: true }] });
  const a = request.agent(app);
  await enterAs(a, 'colector');
  assert.strictEqual((await a.get('/clasa?luna=2027-03')).status, 200);
  assert.strictEqual((await a.get('/clasa/print?luna=2027-03')).status, 200);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE month = '2027-03'").get().n, 0);
});

test('the current month still gets provisional invoices', async () => {
  const { db, app } = await build();
  const a = request.agent(app);
  await enterAs(a);
  await a.get('/plati');
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE month = '2026-12' AND provisional = 1").get().n, 1);
});

test('closing a future month or one before the class is refused', async () => {
  const { db, app } = await build();
  const a = request.agent(app);
  await enterAs(a);
  const csrf = await csrfFrom(a, '/azi');
  const future = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2027-01' });
  assert.strictEqual(future.status, 400);
  const before = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-04' });
  assert.strictEqual(before.status, 400);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM months WHERE closed = 1').get().n, 0);
});

test('a payment on a provisional invoice from the future (left over from the past) is refused', async () => {
  const { db, app } = await build();
  db.prepare(
    `INSERT INTO invoices(month, child_id, days_present, portions, total_afterschool, total_food, total, generated_at, provisional)
     VALUES('2031-05', 1, 22, 0, 660, 0, 660, 'x', 1)`
  ).run();
  const fid = db.prepare("SELECT id FROM invoices WHERE month = '2031-05'").get().id;
  const a = request.agent(app);
  await enterAs(a);
  const csrf = await csrfFrom(a, '/azi');
  const r = await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash', category: 'teacher' });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 0);
});

test('config: an invalid firstMonth stops startup', () => {
  const fs = require('fs');
  const path = require('path');
  const f = path.join(require('os').tmpdir(), `c1-cfg-${process.pid}.json`);
  fs.writeFileSync(f, JSON.stringify({ classroomCode: 'ABCD', firstMonth: '2026-13' }));
  try {
    assert.throws(() => loadConfig(f), /firstMonth/);
  } finally {
    fs.unlinkSync(f);
  }
});

// ---------- 4. CSRF on forms ----------

test('form without csrf, with an expired session: redirect to login, not JSON', async () => {
  const { app } = await build();
  const r = await request(app).post('/azi/toggle').type('form').send({ date: '2026-12-02', childId: '1', field: 'present', value: '0' });
  assert.strictEqual(r.status, 302);
  assert.ok(r.headers.location.endsWith('/login'));
});

test('form with an old csrf, valid session: HTML page with a link back', async () => {
  const { app } = await build();
  const a = request.agent(app);
  await enterAs(a);
  const r = await a
    .post('/azi/toggle')
    .type('form')
    .send({ _csrf: 'vechi', date: '2026-12-02', childId: '1', field: 'present', value: '0' });
  assert.strictEqual(r.status, 403);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.ok(/Reîncarcă/.test(r.text));
});

test('API without csrf: stays JSON 403', async () => {
  const { app } = await build();
  const a = request.agent(app);
  await enterAs(a);
  const r = await a.post('/api/azi').send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.body.error, 'csrf');
});
