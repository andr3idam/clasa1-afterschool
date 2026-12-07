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
CONFIG.englishLessonPrice = 0; // testele de aici verifică plăți/buzunare; engleza are test/engleza.test.js
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi, 3 decembrie 2026

async function build({ children = [], parents = [], temporary = false } = {}) {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  // învățătoarea și-a schimbat deja parola temporară (fluxul primei intrări e testat separat)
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

test('învățătoarea e creată la primul start și se poate autentifica pe nume de utilizator', async () => {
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
  assert.ok(ok.headers.location.endsWith('/schimba-parola')); // parolă temporară la prima intrare

  const row = db.prepare('SELECT * FROM users').get();
  assert.strictEqual(row.username, 'invatatoare');
});

test('fără sesiune, /azi redirect la login; părintele primește 403', async () => {
  const { app } = await build({ children: ['Ana'], parents: [{ username: 'popescu', password: 'parola12345', childId: 1 }] });
  const anon = await request(app).get('/azi');
  assert.strictEqual(anon.status, 302);

  const p = request.agent(app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await p.get('/azi');
  assert.strictEqual(r.status, 403);
});

test('prezență: toggle absent și comandă, calcul corect', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  // fără csrf → 403
  const noCsrf = await agent.post('/api/azi').send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(noCsrf.status, 403);

  const abs = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(abs.status, 200);
  assert.strictEqual(abs.body.present, 0);

  const meal = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  assert.strictEqual(meal.status, 200);
  assert.strictEqual(meal.body.counter.portions, 1);

  const month = db.prepare("SELECT * FROM attendance WHERE date LIKE '2026-12-%'").all();
  assert.ok(month.length >= 2);
});

test('închidere lună: total corect, idempotentă, blocare editare', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-02', childId: 1, field: 'present', value: 0 });
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });

  const close = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(close.status, 200);
  // 1 decembrie e zi liberă (Ziua Națională) → rămân 2 și 3 decembrie: o absență + o masă
  assert.strictEqual(close.body.totals.total, 50);

  const again = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(again.body.already, true);

  // facturile închise se citesc corect în UI (mapare snake_case → camelCase)
  const page = await agent.get('/facturi?luna=2026-12');
  assert.strictEqual(page.status, 200);
  assert.ok(!/undefined|NaN/.test(page.text));
  // la învățătoare nu apare totalul general (doar la părinte): învățătoare 30 + masă 20
  assert.ok(page.text.includes('30,00') && page.text.includes('20,00'));
  const print = await agent.get('/facturi/print?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(print.text));

  // editarea după închidere e refuzată și nu schimbă factura
  const edit = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(edit.status, 409);
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(f.total, 50);
});

test('plăți: cash parțial, depășire respinsă, părinte nu poate marca cash', async () => {
  const { db, app } = await build({
    children: ['Ana'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1 }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const invoice = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(invoice.total, 60); // 2 zile de curs (1 decembrie e liberă) × 30

  const p1 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: 50, method: 'cash' });
  assert.strictEqual(p1.status, 200);
  assert.strictEqual(p1.body.balance, 10);

  const too = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: 15, method: 'cash' });
  assert.strictEqual(too.status, 400);

  const p2 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: 10, method: 'cash' });
  assert.strictEqual(p2.body.balance, 0);

  const negative = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: -10, method: 'cash' });
  assert.strictEqual(negative.status, 400); // corecție fără motiv

  const negativeOk = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: invoice.id, amount: -10, method: 'cash', reason: 'greșeală' });
  assert.strictEqual(negativeOk.status, 200);
  assert.strictEqual(negativeOk.body.balance, 10);

  // părintele nu are voie la cash
  const parent = request.agent(app);
  await parent.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const page = await parent.get('/parinte');
  const m = page.text.match(/data-csrf="([^"]+)"/);
  const csrfP = m ? m[1] : '';
  const cashParent = await parent.post('/api/plata').set('x-csrf-token', csrfP).send({ invoiceId: invoice.id, amount: 5, method: 'cash' });
  assert.strictEqual(cashParent.status, 403);
});

test('redeschiderea lunii e permisă și cu plăți; plata rămâne', async () => {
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

test('părintele vede doar copilul lui; colectorul vede clasa', async () => {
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

test('înregistrare părinte: cod greșit, cod bun → în așteptare → aprobare → login', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });

  const wrong = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'NU', username: 'popescu', name: 'Mama', child_id: 1, password: 'parola12345',
  });
  assert.strictEqual(wrong.status, 400);

  const wrongCode = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'CLASA-XYZ', username: 'popescu', name: 'Mama', child_id: 1, password: 'parola12345',
  });
  assert.ok(wrongCode.text.includes('Codul clasei'));

  const wrongUser = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode, username: 'a', name: 'Mama', child_id: 1, password: 'parola12345',
  });
  assert.ok(wrongUser.text.includes('Numele de utilizator'));

  const good = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode, username: 'popescu', name: 'Mama', child_id: 1, password: 'parola12345',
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

test('învățătoarea creează cont direct, cu parolă temporară (fără email)', async () => {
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

  // contul creat se poate autentifica direct și e forțat să schimbe parola
  const entry = await request(app)
    .post('/login')
    .type('form')
    .send({ username: 'popescu', password: created.body.password });
  assert.strictEqual(entry.status, 302);
  assert.ok(entry.headers.location.endsWith('/schimba-parola'));

  // ecranul Copii & conturi se randează curat
  const page = await agent.get('/copii');
  assert.ok(!/undefined|NaN/.test(page.text));
  assert.ok(page.text.includes('popescu'));
});

test('al treilea părinte al aceluiași copil e refuzat', async () => {
  const { app } = await build({
    children: ['Ana Popescu'],
    parents: [
      { username: 'popescu', password: 'parola12345', childId: 1 },
      { username: 'popescu.m', password: 'parola12345', childId: 1 },
    ],
  });
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode, username: 'popescu.t', name: 'Tata', child_id: 1, password: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('maxim 2'));
});

test('nume de utilizator duplicat la înregistrare e refuzat', async () => {
  const { app } = await build({
    children: ['Ana Popescu', 'Bogdan Ionescu'],
    parents: [{ username: 'ionescu', password: 'parola12345', childId: 2 }],
  });
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: CONFIG.classroomCode, username: 'ionescu', name: 'Mama', child_id: 1, password: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('luat'));
});

test('„Toți absenți" din bara de jos (formular, valoare text "0") chiar îi face absenți', async () => {
  const { db, app } = await build({ children: ['Ana Popescu', 'Bogdan Ionescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  const date = '2026-12-02';

  // un copil notat prezent explicit, ca să se vadă diferența
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date, childId: 1, field: 'present', value: 1 });

  const r = await agent
    .post('/azi/bulk')
    .type('form')
    .send({ _csrf: csrf, date, present: '0' });
  assert.strictEqual(r.status, 302);

  const rows = db.prepare('SELECT * FROM attendance WHERE date = ?').all(date);
  assert.strictEqual(rows.length, 2);
  assert.ok(rows.every((x) => x.present === 0), 'toți trebuie să fie absenți');

  const page = await agent.get('/azi?data=' + date);
  assert.ok(page.text.includes('0 prezenți') || /<span id="c-prezenti">0<\/span>/.test(page.text));

  // și invers: "Toți prezenți"
  await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, date, present: '1' });
  const after = db.prepare('SELECT * FROM attendance WHERE date = ?').all(date);
  assert.ok(after.every((x) => x.present === 1), 'toți trebuie să fie prezenți');
});

test('totalul e separat: cash pe afterschool nu acoperă masa și invers', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  // 1 decembrie e liberă (Ziua Națională) → 2 zile de curs (2 și 3) și o masă
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(f.total_afterschool, 60);
  assert.strictEqual(f.total_food, 20);
  assert.strictEqual(f.total, 80);

  // plata pe afterschool nu are voie să treacă peste 60, deși totalul e 80
  const too = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 80, method: 'cash' });
  assert.strictEqual(too.status, 400);
  assert.ok(too.body.error.includes('afterschool'));

  const cashAfterschool = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 60, method: 'cash', category: 'teacher' });
  assert.strictEqual(cashAfterschool.status, 200);
  assert.strictEqual(cashAfterschool.body.teacherBalance, 0);
  assert.strictEqual(cashAfterschool.body.mealBalance, 20);
  assert.strictEqual(cashAfterschool.body.balance, 20);

  // masa nu se încasează cash de către învățătoare — se plătește prin transfer la colector
  const cashMeal = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 25, method: 'cash', category: 'meal' });
  assert.strictEqual(cashMeal.status, 403);
  assert.ok(cashMeal.body.error.includes('colector'));
});

test('colectorul marchează transfer doar pe masa și ecranul arată ambele buzunare', async () => {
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
  // un singur buton de transfer (pe masă); afterschool-ul e doar informativ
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

  // colectorul nu poate marca cash
  const cash = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ invoiceId: f.id, amount: 10, method: 'cash', category: 'meal' });
  assert.strictEqual(cash.status, 403);

  // ...și nici transfer pe afterschool (acela se dă cash învățătoarei)
  const transferAfterschool = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ invoiceId: f.id, amount: 10, method: 'transfer', category: 'teacher' });
  assert.strictEqual(transferAfterschool.status, 403);

  // ecranul colectorului nu oferă buton pentru afterschool
  const pageAfter = await col.get('/clasa');
  assert.ok(!pageAfter.text.includes('data-categorie="teacher" data-rest'));

  // părintele (necolector) vede ambele sume separate, doar ale copilului lui
  db.prepare("UPDATE users SET collector = 0 WHERE username = 'popescu'").run();
  const noCollector = request.agent(app);
  await noCollector.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const parentView = await noCollector.get('/parinte?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(parentView.text));
  assert.ok(parentView.text.includes('Afterschool — învățătoarei'));
  assert.ok(parentView.text.includes('Masă — catering'));
  assert.ok(parentView.text.includes('de dat: 60,00 lei'));   // afterschool încă neplătit
  assert.ok(parentView.text.includes('achitat'));             // masa a fost achitată prin transfer
  assert.strictEqual((await noCollector.get('/clasa')).status, 403);
});

test('ecranul de plăți al învățătoarei: cash doar pe afterschool, masa e prin transfer', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });

  const page = await agent.get('/plati?luna=2026-12');
  assert.strictEqual(page.status, 200);
  assert.ok(!/undefined|NaN/.test(page.text));
  // un singur buton de încasare (afterschool), niciunul pe masă
  assert.strictEqual((page.text.match(/data-plata=/g) || []).length, 1);
  assert.ok(!page.text.includes('Cash masă'));
  assert.ok(/class="pr pr-masa"[\s\S]*?la colector/.test(page.text), 'masa trimisă la colector');
  // dialogul propriu e disponibil, nu prompt() nativ
  assert.ok(!/prompt\(/.test(page.text));
  assert.ok(page.text.includes('app.js'));

  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  const cashMeal = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 20, method: 'cash', category: 'meal' });
  assert.strictEqual(cashMeal.status, 403);
});

test('toate ecranele învățătoarei se randează curat (fără undefined/NaN)', async () => {
  const { app } = await build({
    children: ['Ana Popescu', 'Bogdan Ionescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });

  const screens = [
    '/azi',
    '/azi?data=2026-12-24',   // zi de vacanță
    '/azi?data=2026-12-05',   // sâmbătă
    '/luna',
    '/luna?luna=2027-02',     // vacanța de schi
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
    assert.ok(!/undefined|NaN/.test(r.text), `${filePath} conține undefined/NaN`);
  }

  // părintele și colectorul
  const p = request.agent(app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  for (const filePath of ['/parinte', '/parinte?luna=2026-11', '/clasa', '/clasa/print?luna=2026-12']) {
    const r = await p.get(filePath);
    assert.strictEqual(r.status, 200, `${filePath} → ${r.status}`);
    assert.ok(!/undefined|NaN/.test(r.text), `${filePath} conține undefined/NaN`);
  }
});

test('ziua liberă marcată manual, apoi ziua de program: comutarea merge', async () => {
  const { db, app } = await build({ children: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);
  // 1 decembrie e oricum liberă (calendarul școlar); marchez și 3 decembrie liberă
  await agent.post('/api/zi').set('x-csrf-token', csrf).send({ date: '2026-12-03', school: 0 });
  const state = await agent.get('/facturi?luna=2026-12');
  assert.ok(state.text.includes('30,00')); // doar 2 decembrie rămâne taxabilă
  const f0 = db.prepare('SELECT COUNT(*) AS n FROM invoices').get();
  assert.strictEqual(f0.n, 0);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const invoice = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(invoice.days_present, 1);
  assert.strictEqual(invoice.total, 30);
});

test('ziua liberă din calendarul școlar: blocată, netaxată, deblocabilă', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginTeacher(agent);

  // 1 decembrie = Ziua Națională, 24 decembrie = vacanța de iarnă
  const page = await agent.get('/azi?data=2026-12-24');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('Vacanța de iarnă'));
  assert.ok(page.text.includes('Am ținut program azi'));

  const blocked = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-24', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(blocked.status, 409);
  assert.ok(blocked.body.error.includes('calendarul școlar'));

  const bulkBlocked = await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, date: '2026-12-24', present: '0' });
  assert.strictEqual(bulkBlocked.status, 409);

  // învățătoarea poate debloca ziua dacă a ținut program
  await agent.post('/api/zi').set('x-csrf-token', csrf).send({ date: '2026-12-24', school: 1 });
  const unlocked = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-24', childId: 1, field: 'meal_order', value: 1 });
  assert.strictEqual(unlocked.status, 200);
  assert.strictEqual(unlocked.body.meal_order, 1);

  // 24 decembrie e deblocată și are masă; 1 decembrie rămâne liberă → se calculează doar
  // zilele de până azi din luna curentă (2 și 3 decembrie) = 60 lei, fără porții
  const closed = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(closed.body.totals.total, 60);
  const day24 = db.prepare("SELECT * FROM days WHERE date = '2026-12-24'").get();
  assert.strictEqual(day24.school, 1);
  assert.strictEqual(day24.source, 'manual');
});

test('importul calendarului nu calcă peste zilele notate de învățătoare', async () => {
  const { db } = await build({ children: ['Ana Popescu'] });
  const d = require('../src/data');
  const h = require('../src/helpers');

  // învățătoarea a notat explicit 24 decembrie ca zi cu program
  await d.setDay(db, '2026-12-24', { school: 1 }, 1);
  const report = d.applyCalendar(db, new Date('2026-12-03T12:00:00Z'));

  assert.ok(report.added.length > 20, 'adaugă zilele libere lipsă');
  assert.ok(report.skipped.some((s) => s.date === '2026-12-24'));
  const day = db.prepare("SELECT * FROM days WHERE date = '2026-12-24'").get();
  assert.strictEqual(day.school, 1);
  assert.strictEqual(day.source, 'manual');

  // idempotent: a doua rulare nu mai adaugă nimic
  const again = d.applyCalendar(db, new Date('2026-12-03T12:00:00Z'));
  assert.strictEqual(again.added.length, 0);
  assert.strictEqual(again.updated.length, report.added.length);

  // o zi din vacanță nu se taxează nici fără nicio notare
  assert.strictEqual(d.defaultSchoolFor(db, '2026-12-28'), 0);
  assert.strictEqual(d.defaultSchoolFor(db, '2026-12-02'), 1); // miercuri, zi de curs
  assert.strictEqual(d.defaultSchoolFor(db, '2026-12-05'), 0); // sâmbătă
  assert.ok(h.weekday('2026-12-05') === 6);

  // o zi din vacanța de toamnă (lună trecută): liberă, apoi deblocată de învățătoare
  assert.strictEqual(d.defaultSchoolFor(db, '2026-10-27'), 0);
  d.setDay(db, '2026-10-27', { school: 1 }, 1);
  assert.strictEqual(d.defaultSchoolFor(db, '2026-10-27'), 1);
});

test('niciun ecran nu folosește dialoguri native (confirm/prompt/alert)', async () => {
  const { app } = await build({
    children: ['Ana Popescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const teacherAgent = request.agent(app);
  await loginTeacher(teacherAgent);
  for (const filePath of ['/azi', '/luna', '/copii', '/plati', '/facturi', '/setari', '/azi?data=2026-12-03']) {
    const r = await teacherAgent.get(filePath);
    assert.strictEqual(r.status, 200, filePath);
    assert.ok(!/\bconfirm\(|\bprompt\(|\balert\(/.test(r.text), filePath + ' folosește un dialog nativ');
  }
  const parentAgent = request.agent(app);
  await parentAgent.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  for (const filePath of ['/parinte', '/clasa']) {
    const r = await parentAgent.get(filePath);
    assert.strictEqual(r.status, 200, filePath);
    assert.ok(!/\bconfirm\(|\bprompt\(|\balert\(/.test(r.text), filePath + ' folosește un dialog nativ');
  }
  // dialogurile aplicației se rezolvă din propriii handleri, nu din evenimentul `close`
  const js = await teacherAgent.get('/app.js');
  assert.strictEqual(js.status, 200);
  assert.ok(/function finish\(/.test(js.text));
  assert.ok(!/addEventListener\(\s*'close'/.test(js.text), 'nu te baza pe evenimentul close al <dialog>');
});

test('colectorul poate marca banii primiți pe masă și înainte de închiderea lunii', async () => {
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
  assert.ok(page.text.includes('provizoriu'), 'luna deschisă se anunță ca provizorie');
  assert.ok(/data-plata="transfer"[^>]*>Achitat</.test(page.text), 'butonul de transfer („Achitat") există înainte de închidere');

  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.ok(f, 'factura provizorie se creează la deschiderea raportului');
  assert.strictEqual(f.provisional, 1);
  assert.strictEqual(f.total_afterschool, 60); // 2 zile × 30
  assert.strictEqual(f.total_food, 40); // 2 porții × 20

  const m = page.text.match(/data-csrf="([^"]+)"/);
  const t = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ invoiceId: f.id, amount: 15, method: 'transfer', category: 'meal' });
  assert.strictEqual(t.status, 200);
  assert.strictEqual(t.body.mealBalance, 25);

  // închiderea lunii nu pierde plata și îngheață factura
  const closed = await teacherAgent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  assert.strictEqual(closed.status, 200);
  const after = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();
  assert.strictEqual(after.provisional, 0);
  assert.strictEqual(after.id, f.id);
  const payment = await teacherAgent.get('/plati?luna=2026-12');
  assert.ok(payment.text.includes('15,00'), 'plata din timpul lunii rămâne pe factură');
  assert.ok(!/undefined|NaN/.test(payment.text));
});

test('corecție: se scoate o sumă introdusă greșit, doar pe buzunarul propriu și cu motiv', async () => {
  const { db, app } = await build({
    children: ['Ana Popescu'],
    parents: [{ username: 'popescu', password: 'parola12345', childId: 1, collector: true }],
  });
  const teacherAgent = request.agent(app);
  const { csrf } = await loginTeacher(teacherAgent);
  await teacherAgent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  const f = db.prepare("SELECT * FROM invoices WHERE month = '2026-12'").get();

  // încasează 60, apoi observă că a greșit și scoate 20
  await teacherAgent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: 60, method: 'cash', category: 'teacher' });
  const noReason = await teacherAgent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: -20, method: 'cash', category: 'teacher' });
  assert.strictEqual(noReason.status, 400);
  const tooMuch = await teacherAgent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: -90, method: 'cash', category: 'teacher', reason: 'am greșit foarte mult' });
  assert.strictEqual(tooMuch.status, 400);

  const correction = await teacherAgent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: -20, method: 'cash', category: 'teacher', reason: 'am scris 60 în loc de 40' });
  assert.strictEqual(correction.status, 200);
  assert.strictEqual(correction.body.teacherPaid, 40);
  assert.strictEqual(correction.body.teacherBalance, 20);

  // butonul de corecție apare doar pe buzunarul propriu: învățătoare → afterschool
  const page = await teacherAgent.get('/plati?luna=2026-12');
  const corrections = page.text.match(/data-corectie="1" data-suma="([^"]+)" data-categorie="([^"]+)"/g) || [];
  assert.ok(corrections.length >= 1, 'apare butonul de corecție pe plățile de afterschool');
  assert.ok(corrections.every((c) => c.includes('data-categorie="teacher"')));

  // învățătoarea nu poate corecta masa (nici măcar o plată existentă acolo)
  const meal = await teacherAgent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: f.id, amount: -10, method: 'cash', category: 'meal', reason: 'nu e treaba mea' });
  assert.strictEqual(meal.status, 403);
});
