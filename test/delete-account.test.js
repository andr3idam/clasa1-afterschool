'use strict';

// Deleting an account (not just deactivating). What must stay behind: the child, the invoices
// and the payments — including „who marked" the payment, so the history is not left without an author.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

const CLOCK = () => new Date('2026-12-03T12:00:00Z');

async function makeWorld() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  const db = openDb(':memory:');
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Ionescu Radu', 1, 'x')").run();
  const hash = await bcrypt.hash('parola12345', 4);
  db.prepare(
    "INSERT INTO users(username, password_hash, name, role, child_id, state, created_at) VALUES('popescu',?,'Popescu Ana','parent',1,'active','x')"
  ).run(hash);
  db.prepare(
    "INSERT INTO users(username, password_hash, name, role, child_id, state, created_at) VALUES('ionescu',?,'Ionescu Radu','parent',2,'active','x')"
  ).run(hash);
  d.applyCalendar(db, CLOCK());
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  const prof = request.agent(app);
  await prof.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const popescu = db.prepare("SELECT * FROM users WHERE username='popescu'").get();
  const ionescu = db.prepare("SELECT * FROM users WHERE username='ionescu'").get();
  return { db, app, prof, popescu, ionescu, config };
}

function login(app, user) {
  const a = request.agent(app);
  return a
    .post('/login')
    .type('form')
    .send({ username: user, password: 'parola12345' })
    .then(() => a);
}

test('the teacher can delete a parent account', async () => {
  const { db, prof, popescu } = await makeWorld();
  const r = await prof
    .post('/api/utilizator/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: popescu.id });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.ok, true);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM users WHERE id = ?').get(popescu.id).c, 0);
});

test('the deleted account can no longer log in, but the child stays', async () => {
  const { db, app, prof, popescu } = await makeWorld();
  await prof
    .post('/api/utilizator/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: popescu.id });
  const r = await request(app).post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  assert.strictEqual(r.status, 401, 'login refuzat');
  assert.match(r.text, /Intrare/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM children').get().c, 2, 'both children stay');
});

test('the payment history keeps the name of the author after the account is deleted', async () => {
  const { db, app, prof, ionescu, config } = await makeWorld();
  // Ionescu becomes a collector so he can mark a transfer on his child's meal; then we delete his account.
  db.prepare('UPDATE users SET collector = 1 WHERE id = ?').run(ionescu.id);
  d.writeDay(db, 2, '2026-12-02', { present: 1, meal_order: 1 });
  d.ensureProvisionalInvoices(db, config, '2026-12', CLOCK());
  const parent = await login(app, 'ionescu');
  const csrfP = await csrf(parent);
  const invoice = db.prepare('SELECT * FROM invoices WHERE child_id = 2 AND month = ?').get('2026-12');
  assert.ok(invoice, 'the provisional invoice exists');
  const r = await parent
    .post('/api/plata')
    .set('x-csrf-token', csrfP)
    .send({ invoiceId: invoice.id, amount: 20, method: 'transfer', category: 'meal' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));

  const before = d.invoicePayments(db, invoice.id);
  assert.strictEqual(before[0].author, 'Ionescu Radu');

  await prof
    .post('/api/utilizator/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: ionescu.id });

  const after = d.invoicePayments(db, invoice.id);
  assert.strictEqual(after.length, 1, 'the payment stays');
  assert.strictEqual(after[0].author, 'Ionescu Radu', 'the author stays recorded, although the account no longer exists');
  assert.strictEqual(after[0].marked_by, null);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM payments').get().c, 1);
});

test('the teacher account cannot be deleted', async () => {
  const { db, prof } = await makeWorld();
  const self = db.prepare("SELECT * FROM users WHERE role='teacher'").get();
  const r = await prof
    .post('/api/utilizator/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: self.id });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /nu se poate șterge/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM users WHERE role=?').get('teacher').c, 1);
});

test('a parent cannot delete accounts', async () => {
  const { db, app, ionescu } = await makeWorld();
  const p = await login(app, 'popescu');
  const r = await p
    .post('/api/utilizator/sterge')
    .set('x-csrf-token', await csrf(p))
    .send({ id: ionescu.id });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM users WHERE id=?').get(ionescu.id).c, 1);
});

test('deactivated accounts appear on /copii and can be reactivated or deleted', async () => {
  const { db, prof, ionescu } = await makeWorld();
  db.prepare("UPDATE users SET state = 'disabled' WHERE id = ?").run(ionescu.id);
  const page = await prof.get('/copii');
  assert.match(page.text, /Conturi dezactivate/);
  assert.match(page.text, /data-stare="\d+" data-valoare="active"/);
  assert.match(page.text, /data-sterge="\d+"/);

  const r = await prof
    .post('/api/utilizator/stare')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: ionescu.id, state: 'active' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT state FROM users WHERE id=?').get(ionescu.id).state, 'active');
});

/** The page CSRF: we take it from the HTML of the first authenticated page that has it. */
async function csrf(agent) {
  for (const filePath of ['/azi', '/copii', '/parinte', '/plati']) {
    const r = await agent.get(filePath);
    const m = /data-csrf="([^"]+)"/.exec(r.text);
    if (m) return m[1];
  }
  throw new Error('no page gave data-csrf');
}
