'use strict';

// English: 20 lei per lesson, on Wednesdays, for each child present on a school day.
// It is part of the afterschool total (cash to the teacher).

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { calculateInvoice } = require('../src/calc');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

const day = (date, present = 1, meal_order = 0) => ({ date, school: 1, present, meal_order });
const ENGLISH = { price: 20, weekday: 3 };

test('calc: a Wednesday present = one English lesson, added to afterschool', () => {
  // 1 Dec 2026 = Tuesday, 2 Dec = Wednesday, 3 Dec = Thursday
  const f = calculateInvoice([day('2026-12-01'), day('2026-12-02'), day('2026-12-03')], 30, 20, ENGLISH);
  assert.strictEqual(f.daysPresent, 3);
  assert.strictEqual(f.englishLessons, 1);
  assert.strictEqual(f.totalEnglish, 20);
  assert.strictEqual(f.totalAfterschool, 3 * 30 + 20);
  assert.strictEqual(f.total, 110);
});

test('calc: absent on Wednesday = no English', () => {
  const f = calculateInvoice([day('2026-12-02', 0)], 30, 20, ENGLISH);
  assert.strictEqual(f.englishLessons, 0);
  assert.strictEqual(f.totalAfterschool, 0);
});

test('calc: Wednesday without school (holiday) = no English', () => {
  const f = calculateInvoice([{ date: '2026-12-23', school: 0, present: 1, meal_order: 0 }], 30, 20, ENGLISH);
  assert.strictEqual(f.englishLessons, 0);
});

test('calc: without the English option, the calculation stays the old one', () => {
  const f = calculateInvoice([day('2026-12-02')], 30, 20);
  assert.strictEqual(f.englishLessons, 0);
  assert.strictEqual(f.totalAfterschool, 30);
});

test('calc: December 2026 until the holiday: 3 Wednesdays (2, 9, 16)', () => {
  const days = [];
  for (let i = 1; i <= 22; i++) {
    const date = '2026-12-' + String(i).padStart(2, '0');
    const dayOfWeek = new Date(date + 'T12:00:00Z').getUTCDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) days.push(day(date));
  }
  const f = calculateInvoice(days, 30, 20, ENGLISH);
  assert.strictEqual(f.englishLessons, 3);
  assert.strictEqual(f.totalEnglish, 60);
});

test('config: englishLessonPrice defaults to 20, englishDay defaults to Wednesday; wrong values stop startup', () => {
  const c = loadConfig(null);
  assert.strictEqual(c.englishLessonPrice, 20);
  assert.strictEqual(c.englishDay, 3);
  const fs = require('fs');
  const f = require('path').join(require('os').tmpdir(), `c1-eng-${process.pid}.json`);
  fs.writeFileSync(f, JSON.stringify({ classroomCode: 'ABCD', englishDay: 9 }));
  try {
    assert.throws(() => loadConfig(f), /englishDay/);
  } finally {
    fs.unlinkSync(f);
  }
});

// ---- integrare ----
const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
CONFIG.afterschoolDayRate = 30;
CONFIG.mealPriceDay = 20;
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Ionescu Mihai', 1, 'x')").run();
  d.writeDay(db, 2, '2026-12-02', { present: 0, meal_order: 0 }); // Mihai absent miercuri
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  return { db, a, csrf };
}

test('current month: English counts in the afterschool total only for whoever attended on Wednesday', async () => {
  const { db } = await build();
  const s = d.monthState(db, CONFIG, '2026-12', CLOCK());
  const ana = s.rows.find((r) => r.name === 'Popescu Ana');
  const mihai = s.rows.find((r) => r.name === 'Ionescu Mihai');
  assert.strictEqual(ana.englishLessons, 1);
  // 1 December is a legal day off: the school days up to today (Thursday 3) are 2 and 3 December
  assert.strictEqual(ana.totalAfterschool, 2 * 30 + 20);
  assert.strictEqual(mihai.englishLessons, 0);
  assert.strictEqual(mihai.totalAfterschool, 1 * 30);
  assert.strictEqual(s.totals.englishLessons, 1);
});

test('closing the month keeps the English lessons on the invoice', async () => {
  const { db, a, csrf } = await build();
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT f.* FROM invoices f JOIN children c ON c.id = f.child_id WHERE c.name = 'Popescu Ana'").get();
  assert.strictEqual(f.english_lessons, 1);
  assert.strictEqual(f.total_afterschool, 80);
  const s = d.monthState(db, CONFIG, '2026-12', CLOCK());
  assert.strictEqual(s.rows.find((r) => r.name === 'Popescu Ana').englishLessons, 1);
});

test('cash payment to the teacher also covers English (a single pocket)', async () => {
  const { db, a, csrf } = await build();
  await a.get('/plati');
  const f = db.prepare("SELECT f.id FROM invoices f JOIN children c ON c.id = f.child_id WHERE c.name = 'Popescu Ana'").get();
  const r = await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 80, method: 'cash' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.teacherBalance, 0);
});

test('screens show English: Invoices, Payments, parent (no undefined/NaN)', async () => {
  const { db, a } = await build();
  for (const p of ['/facturi', '/plati', '/facturi/print']) {
    const r = await a.get(p);
    assert.ok(/[Ee]ngleză/.test(r.text), p + ' shows English');
    assert.ok(!/undefined|NaN/.test(r.text), p);
  }
  const auth = require('../src/auth');
  db.prepare(
    `INSERT INTO users(username, password_hash, name, role, child_id, state, created_at)
     VALUES('popescu', ?, 'P', 'parent', 1, 'active', 'x')`
  ).run(await auth.hashPassword('parola12345'));
  const p = request.agent(a.app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const page = await p.get('/parinte');
  assert.ok(/Engleză/.test(page.text), 'the parent sees English');
  assert.ok(page.text.includes('80,00 lei'), 'totalul de afterschool include engleza');
  assert.ok(!/undefined|NaN/.test(page.text));
});
