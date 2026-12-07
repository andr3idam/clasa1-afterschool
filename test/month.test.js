'use strict';

// Closing the current month requires confirmation with the remaining school days;
// reopening is allowed even with payments (payments stay, amounts are recomputed).

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
CONFIG.afterschoolDayRate = 30;
CONFIG.mealPriceDay = 20;
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi, 3 decembrie 2026

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  return { db, a, csrf };
}

test('remainingDays: the school days after today, without weekends and holidays', () => {
  const db = openDb(':memory:');
  const r = d.remainingDays(db, '2026-12', CLOCK());
  // 4–22 Dec: working days until the winter holiday (Cluj calendar 2026-2027)
  assert.ok(r.length > 0);
  assert.ok(!r.includes('2026-12-03'), 'today is not „remaining\"');
  assert.ok(!r.includes('2026-12-05'), 'Saturday is not a school day');
  assert.ok(r.every((z) => d.defaultSchoolFor(db, z) === 1));
  assert.deepStrictEqual(d.remainingDays(db, '2026-11', CLOCK()), [], 'last month has no remaining days');
});

test('closing the current month without confirmation: 409 with the number of remaining days', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12' });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.body.error, 'zile-ramase');
  assert.strictEqual(r.body.remainingDays, d.remainingDays(db, '2026-12', CLOCK()).length);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM months WHERE closed = 1').get().n, 0);
});

test('closing the current month with confirmation: it closes', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare("SELECT closed FROM months WHERE month = '2026-12'").get().closed, 1);
});

test('confirmation also comes from the form („1\" text)', async () => {
  const { db, a, csrf } = await build();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).type('form').send({ month: '2026-12', confirmRemainingDays: '1' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare("SELECT closed FROM months WHERE month = '2026-12'").get().closed, 1);
});

test('last month closes without confirmation', async () => {
  const { a, csrf } = await build();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });
  assert.strictEqual(r.status, 200);
});

test('the Facturi screen shows the remaining days on the close button', async () => {
  const { db, a } = await build();
  const p = await a.get('/facturi');
  const n = d.remainingDays(db, '2026-12', CLOCK()).length;
  assert.ok(p.text.includes(`data-ramase="${n}"`));
});

test('reopening with payments: the month opens, payments stay on the same invoice', async () => {
  const { db, a, csrf } = await build();
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-11'").get();
  const p = await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 30, method: 'cash' });
  assert.strictEqual(p.status, 200);

  const r = await a.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.payments, 1);
  assert.strictEqual(db.prepare("SELECT closed FROM months WHERE month = '2026-11'").get().closed, 0);
  const after = db.prepare("SELECT * FROM invoices WHERE month = '2026-11'").get();
  assert.strictEqual(after.id, f.id, 'the invoice (with its payments) is not deleted');
  assert.strictEqual(after.provisional, 1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?').get(f.id).n, 1);
});

test('after reopening the amounts are recomputed, and the payment shows in the remainder', async () => {
  const { db, a, csrf } = await build();
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-11'").get();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 30, method: 'cash' });
  await a.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });

  // an absence in the reopened month lowers the total by one rate
  const abs = await a.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-11-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(abs.status, 200);
  const state = d.monthState(db, CONFIG, '2026-11', CLOCK());
  const row = state.rows[0];
  assert.strictEqual(row.totalAfterschool, f.total_afterschool - 30);
  assert.strictEqual(row.teacherPaid, 30);
  assert.strictEqual(row.teacherBalance, f.total_afterschool - 60);

  // re-closing freezes the new amounts and keeps the payment
  const closeRes = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-11' });
  assert.strictEqual(closeRes.status, 200);
  const final = db.prepare("SELECT * FROM invoices WHERE month = '2026-11'").get();
  assert.strictEqual(final.id, f.id);
  assert.strictEqual(final.provisional, 0);
  assert.strictEqual(final.total_afterschool, f.total_afterschool - 30);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?').get(f.id).n, 1);
});
