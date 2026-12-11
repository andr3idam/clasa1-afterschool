'use strict';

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
CONFIG.englishLessonPrice = 0; // the tests here check payments/pockets; English has test/english.test.js
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi, 3 decembrie 2026

async function build({ children = [], parents = [], temporary = false } = {}) {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  // the teacher has already changed the temporary password (the first-login flow is tested separately)
  if (!temporary) db.prepare("UPDATE users SET temporary_password = 0 WHERE role = 'teacher'").run();
  for (const name of children) {
    db.prepare('INSERT INTO children(name, active, created_at) VALUES(?,1,?)').run(name, new Date().toISOString());
  }
  for (const p of parents) {
    const hash = await auth.hashPassword(p.password);
    db.prepare(
      `INSERT INTO users(username, password_hash, name, role, child_id, collector, state, created_at)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(p.username, hash, p.name || p.username, 'parent', p.childId, p.collector ? 1 : 0, p.state || 'active', new Date().toISOString());
  }
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 'test-secret', clock: CLOCK, secureCookie: false });
  return { db, app };
}

async function loginTeacher(agent) {
  await agent.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await agent.get('/azi');
  const m = page.text.match(/data-csrf="([^"]+)"/);
  return { csrf: m ? m[1] : '', page };
}

test('the teacher is created on first start and can log in by username', async () => {
  const { db, app } = await build({ temporary: true });
  const agent = request.agent(app);
  const page = await agent.get('/login');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('Nume de utilizator'));
  assert.ok(!/type="email"/.test(page.text));

  const bad = await agent.post('/login').type('form').send({ username: 'invatatoare', password: 'gresit' });
  assert.strictEqual(bad.status, 401);

  const ok = await agent.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  assert.strictEqual(ok.status, 302);
  assert.ok(ok.headers.location.endsWith('/schimba-parola')); // temporary password on first login

  const row = db.prepare('SELECT * FROM users').get();
  assert.strictEqual(row.username, 'invatatoare');
});

test('without a session, /azi redirects to login; the parent gets 403', async () => {
  const { app } = await build({ children: ['Ana'], parents: [{ username: 'popescu', password: 'parola12345', childId: 1 }] });
  const anon = await request(app).get('/azi');
  assert.strictEqual(anon.status, 302);

  const p = request.agent(app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await p.get('/azi');
  assert.strictEqual(r.status, 403);
});

test('attendance: toggle absent and order, correct calculation', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  // without csrf → 403
  const noCsrf = await agent.post('/api/azi').send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(noCsrf.status, 403);

  const abs = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(abs.status, 200);
  assert.strictEqual(abs.body.present, 0);

  const meal = await agent
    .post('/api/azi')
    .set('x-csrf-token', csrf)
    .send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  assert.strictEqual(meal.status, 200);
  assert.strictEqual(meal.body.counter.portions, 1);

  const month = db.prepare("SELECT * FROM attendance WHERE date LIKE '2026-12-%'").all();
  assert.ok(month.length >= 2);
});

test('month close: correct total, idempotent, editing blocked', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });

  const close = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(close.status, 200);
  // 1 December is a day off (National Day) → 2 and 3 December remain: one absence + one meal
  assert.strictEqual(close.body.totals.total, 50);

  const again = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(again.body.already, true);

  // closed invoices are read correctly in the UI (snake_case → camelCase mapping)
  const page = await agent.get('/facturi?luna=2026-12');
  assert.strictEqual(page.status, 200);
  assert.ok(!/undefined|NaN/.test(page.text));
  // the teacher does not see the grand total (only the parent does): teacher 30 + meal 20
  assert.ok(page.text.includes('30,00') && page.text.includes('20,00'));
  const print = await agent.get('/facturi/print?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(print.text));

  // editing after close is refused and does not change the invoice
  const edit = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(edit.status, 409);
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(f.total, 50);
});

test('payments: partial cash, overpayment rejected, parent cannot mark cash', async () => {
  const { db, app } = await build({
    children: ['Ana'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1 }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const invoice = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(invoice.total, 60); // 2 school days (1 December is a day off) × 30

  const p1 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: 50, method: 'cash' });
  assert.strictEqual(p1.status, 200);
  assert.strictEqual(p1.body.balance, 10);

  const too = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: 15, method: 'cash' });
  assert.strictEqual(too.status, 400);

  const p2 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: 10, method: 'cash' });
  assert.strictEqual(p2.body.balance, 0);

  const negative = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: -10, method: 'cash' });
  assert.strictEqual(negative.status, 400); // correction without a reason

  const negativeOk = await agent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: invoice.id, amount: -10, method: 'cash', reason: 'greșeală' });
  assert.strictEqual(negativeOk.status, 200);
  assert.strictEqual(negativeOk.body.balance, 10);

  // the parent is not allowed to pay cash
  const parent = request.agent(app);
  await parent.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const page = await parent.get('/parinte');
  const m = page.text.match(/data-csrf="([^"]+)"/);
  const csrfP = m ? m[1] : '';
  const cashParent = await parent.post('/api/plata').set('x-csrf-token', csrfP).send({ invoiceId: invoice.id, amount: 5, method: 'cash' });
  assert.strictEqual(cashParent.status, 403);
});

test('reopening the month is allowed even with payments; the payment stays', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 10, method: 'cash' });
  const r = await agent.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ month: '2026-12' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?').get(f.id).n, 1);
});

test('the parent sees only their own child; the collector sees the class', async () => {
  const { app } = await build({
    children: ['Ana Popescu', 'Bogdan Ionescu'],
    parents: [
      { username: 'popescu', password: 'parola12345', childId: 1 },
      { username: 'ionescu', password: 'parola12345', childId: 2, collector: true },
    ],
  });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const parentPage = await a.get('/parinte');
  assert.strictEqual(parentPage.status, 200);
  assert.ok(parentPage.text.includes('Ana Popescu'));
  assert.ok(!parentPage.text.includes('Ionescu'));
  assert.strictEqual((await a.get('/clasa')).status, 403);

  const b = request.agent(app);
  await b.post('/login').type('form').send({ username: 'ionescu', password: 'parola12345' });
  const classPage = await b.get('/clasa');
  assert.strictEqual(classPage.status, 200);
  assert.ok(classPage.text.includes('Ana Popescu') && classPage.text.includes('Bogdan Ionescu'));
});

test('parent registration: wrong code, good code → pending → approval → login', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });

  const wrong = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'NU',
    username: 'popescu',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.strictEqual(wrong.status, 400);

  const wrongCode = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'CLASA-XYZ',
    username: 'popescu',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.ok(wrongCode.text.includes('Codul clasei'));

  const wrongUser = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode,
    username: 'a',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.ok(wrongUser.text.includes('Numele de utilizator'));

  const good = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode,
    username: 'popescu',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.strictEqual(good.status, 200);
  assert.ok(good.text.includes('Cererea a fost trimisă'));

  const blocked = await request(app).post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  assert.strictEqual(blocked.status, 403);

  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  const id = db.prepare("SELECT id FROM users WHERE username = 'popescu'").get().id;
  const approval = await agent.post('/api/utilizator/aprobare').set('x-csrf-token', csrf).send({ id, decision: 'approve' });
  assert.strictEqual(approval.status, 200);

  const ok = await request(app).post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  assert.strictEqual(ok.status, 302);
});

test('the teacher creates an account directly, with a temporary password (no email)', async () => {
  const { app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  const missing = await agent.post('/api/utilizator/creaza').set('x-csrf-token', csrf).send({ childId: 1, username: 'x' });
  assert.strictEqual(missing.status, 400);

  const created = await agent.post('/api/utilizator/creaza').set('x-csrf-token', csrf).send({ childId: 1, username: 'popescu' });
  assert.strictEqual(created.status, 200);
  assert.strictEqual(created.body.username, 'popescu');
  assert.strictEqual(created.body.password.length, 8);
  assert.ok(!Object.prototype.hasOwnProperty.call(created.body, 'email'));

  const double = await agent.post('/api/utilizator/creaza').set('x-csrf-token', csrf).send({ childId: 1, username: 'popescu' });
  assert.strictEqual(double.status, 409);

  // the created account can log in directly and is forced to change the password
  const entry = await request(app).post('/login').type('form').send({ username: 'popescu', password: created.body.password });
  assert.strictEqual(entry.status, 302);
  assert.ok(entry.headers.location.endsWith('/schimba-parola'));

  // the Copii & conturi screen renders cleanly
  const page = await agent.get('/copii');
  assert.ok(!/undefined|NaN/.test(page.text));
  assert.ok(page.text.includes('popescu'));
});

test('a third parent of the same child is refused', async () => {
  const { app } = await build({
    children: ['Ana Popescu'],
    parents: [
      { username: 'popescu', password: 'parola12345', childId: 1 },
      { username: 'popescu.m', password: 'parola12345', childId: 1 },
    ],
  });
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode,
    username: 'popescu.t',
    name: 'Tata',
    child_id: 1,
    password: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('maxim 2'));
});

test('duplicate username at registration is refused', async () => {
  const { app } = await build({
    children: ['Ana Popescu', 'Bogdan Ionescu'],
    parents: [{ username: 'ionescu', password: 'parola12345', childId: 2 }],
  });
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode,
    username: 'ionescu',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('luat'));
});

test('„Toți absenți" from the bottom bar (form, text value "0") really makes them absent', async () => {
  const { db, app } = await build({ children: ['Ana Popescu', 'Bogdan Ionescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  const date = '2026-12-02';

  // a child explicitly marked present, so the difference is visible
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date, childId: 1, field: 'present', value: 1 });

  const r = await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, date, present: '0' });
  assert.strictEqual(r.status, 302);

  const rows = db.prepare('SELECT * FROM attendance WHERE date = ?').all(date);
  assert.strictEqual(rows.length, 2);
  assert.ok(
    rows.every((x) => x.present === 0),
    'all must be absent'
  );

  const page = await agent.get('/azi?data=' + date);
  assert.ok(page.text.includes('0 prezenți') || /<span id="c-prezenti">0<\/span>/.test(page.text));

  // and the reverse: "Toți prezenți"
  await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, date, present: '1' });
  const after = db.prepare('SELECT * FROM attendance WHERE date = ?').all(date);
  assert.ok(
    after.every((x) => x.present === 1),
    'all must be present'
  );
});

test('the total is split: cash on afterschool does not cover the meal and vice versa', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  // 1 December is a day off (National Day) → 2 school days (2 and 3) and one meal
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(f.total_afterschool, 60);
  assert.strictEqual(f.total_food, 20);
  assert.strictEqual(f.total, 80);

  // a payment on afterschool must not exceed 60, although the total is 80
  const too = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 80, method: 'cash' });
  assert.strictEqual(too.status, 400);
  assert.ok(too.body.error.includes('afterschool'));

  const cashAfterschool = await agent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: 60, method: 'cash', category: 'teacher' });
  assert.strictEqual(cashAfterschool.status, 200);
  assert.strictEqual(cashAfterschool.body.teacherBalance, 0);
  assert.strictEqual(cashAfterschool.body.mealBalance, 20);
  assert.strictEqual(cashAfterschool.body.balance, 20);

  // the meal is not collected in cash by the teacher — it is paid by transfer to the collector
  const cashMeal = await agent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: 25, method: 'cash', category: 'meal' });
  assert.strictEqual(cashMeal.status, 403);
  assert.ok(cashMeal.body.error.includes('colector'));
});

test('the collector marks transfer only on the meal and the screen shows both pockets', async () => {
  const { db, app } = await build({
    children: ['Ana Popescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const teacherAgent = request.agent(app);
  const { csrf } = await loginTeacher(teacherAgent);
  await teacherAgent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  await teacherAgent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();

  const col = request.agent(app);
  await col.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const page = await col.get('/clasa');
  assert.strictEqual(page.status, 200);
  assert.ok(!/undefined|NaN/.test(page.text));
  assert.ok(page.text.includes('Masă · catering'));
  // a single transfer button (on the meal); afterschool is informational only
  assert.strictEqual((page.text.match(/data-plata="transfer"[^>]*>Achitat</g) || []).length, 1);
  assert.ok(!page.text.includes('data-categorie="teacher" data-rest'));
  const m = page.text.match(/data-csrf="([^"]+)"/);

  const t = await col
    .post('/api/plata')
    .set('x-csrf-token', m[1])
    .send({ invoiceId: f.id, amount: 20, method: 'transfer', category: 'meal' });
  assert.strictEqual(t.status, 200);
  assert.strictEqual(t.body.mealBalance, 0);
  assert.strictEqual(t.body.teacherBalance, 60);

  // the collector cannot mark cash
  const cash = await col
    .post('/api/plata')
    .set('x-csrf-token', m[1])
    .send({ invoiceId: f.id, amount: 10, method: 'cash', category: 'meal' });
  assert.strictEqual(cash.status, 403);

  // ...nor transfer on afterschool (that is given as cash to the teacher)
  const transferAfterschool = await col
    .post('/api/plata')
    .set('x-csrf-token', m[1])
    .send({ invoiceId: f.id, amount: 10, method: 'transfer', category: 'teacher' });
  assert.strictEqual(transferAfterschool.status, 403);

  // the collector screen offers no button for afterschool
  const pageAfter = await col.get('/clasa');
  assert.ok(!pageAfter.text.includes('data-categorie="teacher" data-rest'));

  // the parent (non-collector) sees both amounts separately, only for their own child
  db.prepare("UPDATE users SET collector = 0 WHERE username = 'popescu'").run();
  const noCollector = request.agent(app);
  await noCollector.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const parentView = await noCollector.get('/parinte?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(parentView.text));
  assert.ok(parentView.text.includes('Afterschool — învățătoarei'));
  assert.ok(parentView.text.includes('Masă — catering'));
  assert.ok(parentView.text.includes('de dat: 60,00 lei')); // afterschool not yet paid
  assert.ok(parentView.text.includes('achitat')); // the meal was paid by transfer
  assert.strictEqual((await noCollector.get('/clasa')).status, 403);
});

test('the teacher payments screen: cash only on afterschool, the meal is by transfer', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });

  const page = await agent.get('/plati?luna=2026-12');
  assert.strictEqual(page.status, 200);
  assert.ok(!/undefined|NaN/.test(page.text));
  // a single collect button (afterschool), none on the meal
  assert.strictEqual((page.text.match(/data-plata=/g) || []).length, 1);
  assert.ok(!page.text.includes('Cash masă'));
  assert.ok(/<td class="r col-det masa">[\s\S]*?la colector/.test(page.text), 'meal sent to the collector');
  // the custom dialog is available, not the native prompt()
  assert.ok(!/prompt\(/.test(page.text));
  assert.ok(page.text.includes('app.js'));

  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  const cashMeal = await agent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: 20, method: 'cash', category: 'meal' });
  assert.strictEqual(cashMeal.status, 403);
});

test('all teacher screens render cleanly (no undefined/NaN)', async () => {
  const { app } = await build({
    children: ['Ana Popescu', 'Bogdan Ionescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });

  const screens = [
    '/azi',
    '/azi?data=2026-12-24', // holiday day
    '/azi?data=2026-12-05', // Saturday
    '/luna',
    '/luna?luna=2027-02', // ski holiday
    '/facturi',
    '/facturi?luna=2026-11',
    '/facturi/print?luna=2026-12',
    '/plati',
    '/copii',
    '/setari',
    '/schimba-parola',
  ];
  for (const filePath of screens) {
    const r = await agent.get(filePath);
    assert.strictEqual(r.status, 200, `${filePath} → ${r.status}`);
    assert.ok(!/undefined|NaN/.test(r.text), `${filePath} contains undefined/NaN`);
  }

  // the parent and the collector
  const p = request.agent(app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  for (const filePath of ['/parinte', '/parinte?luna=2026-11', '/clasa', '/clasa/print?luna=2026-12']) {
    const r = await p.get(filePath);
    assert.strictEqual(r.status, 200, `${filePath} → ${r.status}`);
    assert.ok(!/undefined|NaN/.test(r.text), `${filePath} contains undefined/NaN`);
  }
});

test('day off marked manually, then the school day: switching works', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  // 1 December is a day off anyway (school calendar); I also mark 3 December as a day off
  await agent.post('/api/zi').set('x-csrf-token', csrf).send({ date: '2026-12-03', school: 0 });
  const state = await agent.get('/facturi?luna=2026-12');
  assert.ok(state.text.includes('30,00')); // only 2 December remains chargeable
  const f0 = db.prepare('SELECT COUNT(*) AS n FROM invoices').get();
  assert.strictEqual(f0.n, 0);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const invoice = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(invoice.days_present, 1);
  assert.strictEqual(invoice.total, 30);
});

test('day off from the school calendar: blocked, not charged, unblockable', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  // 1 December = National Day, 24 December = winter holiday
  const page = await agent.get('/azi?data=2026-12-24');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('Vacanța de iarnă'));
  assert.ok(page.text.includes('Am ținut program azi'));

  const blocked = await agent
    .post('/api/azi')
    .set('x-csrf-token', csrf)
    .send({ date: '2026-12-24', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(blocked.status, 409);
  assert.ok(blocked.body.error.includes('calendarul școlar'));

  const bulkBlocked = await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, date: '2026-12-24', present: '0' });
  assert.strictEqual(bulkBlocked.status, 409);

  // the teacher can unblock the day if she held school
  await agent.post('/api/zi').set('x-csrf-token', csrf).send({ date: '2026-12-24', school: 1 });
  const unlocked = await agent
    .post('/api/azi')
    .set('x-csrf-token', csrf)
    .send({ date: '2026-12-24', childId: 1, field: 'meal_order', value: 1 });
  assert.strictEqual(unlocked.status, 200);
  assert.strictEqual(unlocked.body.meal_order, 1);

  // 24 December is unblocked and has a meal; 1 December stays a day off → only the days up to
  // today in the current month are computed (2 and 3 December) = 60 lei, no portions
  const closed = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(closed.body.totals.total, 60);
  const day24 = db.prepare("SELECT * FROM days WHERE date = '2026-12-24'").get();
  assert.strictEqual(day24.school, 1);
  assert.strictEqual(day24.source, 'manual');
});

test('the calendar import does not overwrite the days recorded by the teacher', async () => {
  const { db } = await build({ children: ['Ana Popescu'] });
  const d = require('../src/data');
  const h = require('../src/helpers');

  // the teacher explicitly recorded 24 December as a school day
  await d.setDay(db, '2026-12-24', { school: 1 }, 1);
  const report = d.applyCalendar(db, new Date('2026-12-03T12:00:00Z'));

  assert.ok(report.added.length > 20, 'adds the missing days off');
  assert.ok(report.skipped.some((s) => s.date === '2026-12-24'));
  const day = db.prepare("SELECT * FROM days WHERE date = '2026-12-24'").get();
  assert.strictEqual(day.school, 1);
  assert.strictEqual(day.source, 'manual');

  // idempotent: the second run adds nothing more
  const again = d.applyCalendar(db, new Date('2026-12-03T12:00:00Z'));
  assert.strictEqual(again.added.length, 0);
  assert.strictEqual(again.updated.length, report.added.length);

  // a holiday day is not charged even with no record
  assert.strictEqual(d.defaultSchoolFor(db, '2026-12-28'), 0);
  assert.strictEqual(d.defaultSchoolFor(db, '2026-12-02'), 1); // Wednesday, school day
  assert.strictEqual(d.defaultSchoolFor(db, '2026-12-05'), 0); // Saturday
  assert.ok(h.weekday('2026-12-05') === 6);

  // a day from the autumn holiday (last month): day off, then unblocked by the teacher
  assert.strictEqual(d.defaultSchoolFor(db, '2026-10-27'), 0);
  d.setDay(db, '2026-10-27', { school: 1 }, 1);
  assert.strictEqual(d.defaultSchoolFor(db, '2026-10-27'), 1);
});

test('no screen uses native dialogs (confirm/prompt/alert)', async () => {
  const { app } = await build({
    children: ['Ana Popescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const teacherAgent = request.agent(app);
  await loginTeacher(teacherAgent);
  for (const filePath of ['/azi', '/luna', '/copii', '/plati', '/facturi', '/setari', '/azi?data=2026-12-03']) {
    const r = await teacherAgent.get(filePath);
    assert.strictEqual(r.status, 200, filePath);
    assert.ok(!/\bconfirm\(|\bprompt\(|\balert\(/.test(r.text), filePath + ' uses a native dialog');
  }
  const parentAgent = request.agent(app);
  await parentAgent.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  for (const filePath of ['/parinte', '/clasa']) {
    const r = await parentAgent.get(filePath);
    assert.strictEqual(r.status, 200, filePath);
    assert.ok(!/\bconfirm\(|\bprompt\(|\balert\(/.test(r.text), filePath + ' uses a native dialog');
  }
  // the app dialogs resolve from their own handlers, not from the `close` event
  const js = await teacherAgent.get('/app.js');
  assert.strictEqual(js.status, 200);
  assert.ok(/function finish\(/.test(js.text));
  assert.ok(!/addEventListener\(\s*'close'/.test(js.text), 'do not rely on the close event of <dialog>');
});

test('the collector can mark the money received for the meal even before the month is closed', async () => {
  const { db, app } = await build({
    children: ['Ana Popescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const teacherAgent = request.agent(app);
  const { csrf } = await loginTeacher(teacherAgent);
  await teacherAgent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'meal_order', value: 1 });
  await teacherAgent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });

  const col = request.agent(app);
  await col.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const page = await col.get('/clasa');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('provizoriu'), 'the open month is announced as provisional');
  assert.ok(/data-plata="transfer"[^>]*>Achitat</.test(page.text), 'the transfer button („Achitat") exists before closing');

  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.ok(f, 'the provisional invoice is created when the report is opened');
  assert.strictEqual(f.provisional, 1);
  assert.strictEqual(f.total_afterschool, 60); // 2 zile × 30
  assert.strictEqual(f.total_food, 40); // 2 portions × 20

  const m = page.text.match(/data-csrf="([^"]+)"/);
  const t = await col
    .post('/api/plata')
    .set('x-csrf-token', m[1])
    .send({ invoiceId: f.id, amount: 15, method: 'transfer', category: 'meal' });
  assert.strictEqual(t.status, 200);
  assert.strictEqual(t.body.mealBalance, 25);

  // closing the month does not lose the payment and freezes the invoice
  const closed = await teacherAgent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(closed.status, 200);
  const after = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(after.provisional, 0);
  assert.strictEqual(after.id, f.id);
  const payment = await teacherAgent.get('/plati?luna=2026-12');
  assert.ok(payment.text.includes('15,00'), 'the payment made during the month stays on the invoice');
  assert.ok(!/undefined|NaN/.test(payment.text));
});

test('correction: a wrongly entered amount is removed, only on the own pocket and with a reason', async () => {
  const { db, app } = await build({
    children: ['Ana Popescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const teacherAgent = request.agent(app);
  const { csrf } = await loginTeacher(teacherAgent);
  await teacherAgent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();

  // collects 60, then notices the mistake and removes 20
  await teacherAgent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: 60, method: 'cash', category: 'teacher' });
  const noReason = await teacherAgent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: -20, method: 'cash', category: 'teacher' });
  assert.strictEqual(noReason.status, 400);
  const tooMuch = await teacherAgent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: -90, method: 'cash', category: 'teacher', reason: 'am greșit foarte mult' });
  assert.strictEqual(tooMuch.status, 400);

  const correction = await teacherAgent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: -20, method: 'cash', category: 'teacher', reason: 'am scris 60 în loc de 40' });
  assert.strictEqual(correction.status, 200);
  assert.strictEqual(correction.body.teacherPaid, 40);
  assert.strictEqual(correction.body.teacherBalance, 20);

  // the correction button appears only on one's own pocket: teacher → afterschool
  const page = await teacherAgent.get('/plati?luna=2026-12');
  const corrections = page.text.match(/data-corectie="1" data-suma="([^"]+)" data-categorie="([^"]+)"/g) || [];
  assert.ok(corrections.length >= 1, 'the correction button appears on the afterschool payments');
  assert.ok(corrections.every((c) => c.includes('data-categorie="teacher"')));

  // the teacher cannot correct the meal (not even an existing payment there)
  const meal = await teacherAgent
    .post('/api/plata')
    .set('x-csrf-token', csrf)
    .send({ invoiceId: f.id, amount: -10, method: 'cash', category: 'meal', reason: 'nu e treaba mea' });
  assert.strictEqual(meal.status, 403);
});
