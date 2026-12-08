'use strict';

// „Resetează luna": deletes everything belonging to a month (payments, invoices, closing, attendance, day notes),
// keeps the school calendar, children and accounts; leaves a JSON copy of what it deleted.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
const CLOCK = () => new Date('2026-12-03T12:00:00Z');

async function build(dbFile = ':memory:') {
  const db = openDb(dbFile);
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  return { db, a, csrf };
}

/** November with everything: absence, menu, closed month, a payment. Plus an absence in December. */
async function populate({ a, csrf, db }) {
  await a.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-11-03', childId: 1, field: 'present', value: 0 });
  await a.post('/api/zi').set('x-csrf-token', csrf).send({ date: '2026-11-04', school: 0 }); // manually recorded day
  await a.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });
  const f = db.prepare("SELECT id FROM invoices WHERE month = '2026-11'").get();
  const p = await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 30, method: 'cash' });
  assert.strictEqual(p.status, 200);
}

const number = (db, sql, ...args) => db.prepare(sql).get(...args).n;

test('reset without the correct confirmation is refused and deletes nothing', async () => {
  const ctx = await build();
  await populate(ctx);
  const r = await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ month: '2026-11', confirmation: 'da' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(number(ctx.db, "SELECT COUNT(*) AS n FROM invoices WHERE month = '2026-11'"), 1);
});

test('resetting the month deletes payments, invoices, closing, attendance and day notes', async () => {
  const ctx = await build();
  await populate(ctx);
  const r = await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ month: '2026-11', confirmation: '2026-11' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(
    {
      payments: r.body.deleted.payments,
      invoices: r.body.deleted.invoices,
      attendance: r.body.deleted.attendance,
      months: r.body.deleted.months,
    },
    { payments: 1, invoices: 1, attendance: 1, months: 1 }
  );
  const { db } = ctx;
  assert.strictEqual(number(db, 'SELECT COUNT(*) AS n FROM payments'), 0);
  assert.strictEqual(number(db, "SELECT COUNT(*) AS n FROM invoices WHERE month = '2026-11'"), 0);
  assert.strictEqual(number(db, "SELECT COUNT(*) AS n FROM months WHERE month = '2026-11'"), 0);
  assert.strictEqual(number(db, "SELECT COUNT(*) AS n FROM attendance WHERE date LIKE '2026-11-%'"), 0);
  assert.strictEqual(number(db, "SELECT COUNT(*) AS n FROM days WHERE date = '2026-11-04'"), 0, 'the manually recorded day disappears');
});

test('reset keeps the school calendar, other months, children and accounts', async () => {
  const ctx = await build();
  await populate(ctx);
  const { db } = ctx;
  const calendarBefore = number(db, "SELECT COUNT(*) AS n FROM days WHERE source = 'calendar' AND date LIKE '2026-11-%'");
  assert.ok(calendarBefore > 0, 'noiembrie are zile libere din calendar (Sf. Andrei)');
  await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ month: '2026-11', confirmation: '2026-11' });
  assert.strictEqual(number(db, "SELECT COUNT(*) AS n FROM days WHERE source = 'calendar' AND date LIKE '2026-11-%'"), calendarBefore);
  assert.strictEqual(number(db, "SELECT COUNT(*) AS n FROM attendance WHERE date = '2026-12-02'"), 1, 'decembrie neatins');
  assert.strictEqual(number(db, 'SELECT COUNT(*) AS n FROM children'), 1);
  assert.strictEqual(number(db, 'SELECT COUNT(*) AS n FROM users'), 1);
});

test('after reset the month can be worked on again (it is open again, everyone present by default)', async () => {
  const ctx = await build();
  await populate(ctx);
  await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ month: '2026-11', confirmation: '2026-11' });
  const state = d.monthState(ctx.db, CONFIG, '2026-11', CLOCK());
  assert.strictEqual(state.closed, false);
  assert.strictEqual(state.rows[0].paid, 0);
  const ok = await ctx.a
    .post('/api/azi')
    .set('x-csrf-token', ctx.csrf)
    .send({ date: '2026-11-05', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(ok.status, 200);
});

test('reset writes a JSON copy of everything it deleted, next to the database', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-reset-'));
  try {
    const ctx = await build(path.join(dir, 't.db'));
    await populate(ctx);
    const r = await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ month: '2026-11', confirmation: '2026-11' });
    assert.ok(r.body.backupFile, 'the response says where the copy is');
    const backupFile = JSON.parse(fs.readFileSync(path.join(dir, 'backups', r.body.backupFile), 'utf8'));
    assert.strictEqual(backupFile.month, '2026-11');
    assert.strictEqual(backupFile.payments.length, 1);
    assert.strictEqual(backupFile.invoices.length, 1);
    assert.strictEqual(backupFile.attendance.length, 1);
    ctx.db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a parent cannot reset a month', async () => {
  const ctx = await build();
  const auth = require('../src/auth');
  ctx.db
    .prepare(
      `INSERT INTO users(username, password_hash, name, role, child_id, collector, state, created_at)
     VALUES('popescu', ?, 'P', 'parent', 1, 1, 'active', 'x')`
    )
    .run(await auth.hashPassword('parola12345'));
  const p = request.agent(ctx.a.app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const csrf = (await p.get('/parinte')).text.match(/data-csrf="([^"]+)"/)[1];
  const r = await p.post('/api/reseteaza-luna').set('x-csrf-token', csrf).send({ month: '2026-11', confirmation: '2026-11' });
  assert.strictEqual(r.status, 403);
});

test('the Facturi screen has the month reset button', async () => {
  const ctx = await build();
  const p = await ctx.a.get('/facturi?luna=2026-11');
  assert.ok(p.text.includes('data-actiune="reseteaza"'));
});
