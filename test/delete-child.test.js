'use strict';

// Deleting a child from the list. Without payments = simple. With payments in the history, the server asks for the
// child's name typed by hand, so that deletion is not an accidental tap on the phone.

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
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 });
  d.writeDay(db, 2, '2026-12-02', { present: 1, meal_order: 0 });

  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  const prof = request.agent(app);
  await prof.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return { db, app, prof, config };
}

async function csrf(agent) {
  for (const filePath of ['/copii', '/azi', '/parinte']) {
    const r = await agent.get(filePath);
    const m = /data-csrf="([^"]+)"/.exec(r.text);
    if (m) return m[1];
  }
  throw new Error('no data-csrf');
}

test('a child without payments is deleted along with attendance and accounts', async () => {
  const { db, prof } = await makeWorld();
  const r = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 1 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM children WHERE id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM attendance WHERE child_id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM users WHERE child_id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM children').get().c, 1, 'the other child stays');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM attendance WHERE child_id = 2').get().c, 1);
});

test('with payments in the history, deletion without the typed name is refused (400)', async () => {
  const { db, prof, config } = await makeWorld();
  d.ensureProvisionalInvoices(db, config, '2026-12', CLOCK());
  const f = db.prepare('SELECT * FROM invoices WHERE child_id = 1').get();
  db.prepare(
    "INSERT INTO payments(invoice_id, amount, method, category, marked_by, marked_by_name, marked_at) VALUES(?,30,'cash','teacher',1,'Învățătoare','2026-12-03')"
  ).run(f.id);

  const r = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 1 });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /are o plată/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM children WHERE id = 1').get().c, 1, 'stays untouched');

  const r2 = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 1, confirmation: 'Alt nume' });
  assert.strictEqual(r2.status, 400, 'alt nume nu ajunge');
});

test('with the name typed correctly, the child disappears together with invoices and payments', async () => {
  const { db, prof, config } = await makeWorld();
  d.ensureProvisionalInvoices(db, config, '2026-12', CLOCK());
  const invoices = db.prepare('SELECT * FROM invoices').all();
  db.prepare(
    "INSERT INTO payments(invoice_id, amount, method, category, marked_by, marked_by_name, marked_at) VALUES(?,30,'cash','teacher',1,'Învățătoare','2026-12-03')"
  ).run(invoices.find((f) => f.child_id === 1).id);

  const r = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 1, confirmation: ' Popescu Ana ' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM children WHERE id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM invoices WHERE child_id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM payments').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM invoices').get().c, 1, "the other child's invoice stays");
});

test('a parent cannot delete a child', async () => {
  const { db, app } = await makeWorld();
  const p = request.agent(app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await p
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(p))
    .send({ id: 1 });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM children WHERE id = 1').get().c, 1);
});

test('nonexistent child → 404', async () => {
  const { prof } = await makeWorld();
  const r = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 999 });
  assert.strictEqual(r.status, 404);
});

test('/copii shows the delete button and the number of payments', async () => {
  const { db, prof, config } = await makeWorld();
  d.ensureProvisionalInvoices(db, config, '2026-12', CLOCK());
  const f = db.prepare('SELECT * FROM invoices WHERE child_id = 1').get();
  db.prepare(
    "INSERT INTO payments(invoice_id, amount, method, category, marked_by, marked_by_name, marked_at) VALUES(?,30,'cash','teacher',1,'Învățătoare','2026-12-03')"
  ).run(f.id);
  const r = await prof.get('/copii');
  assert.match(r.text, /data-sterge-copil="1"/);
  assert.match(r.text, /data-nume="Popescu Ana" data-plati="1" data-suma="30,00 lei"/);
});
