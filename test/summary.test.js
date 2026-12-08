'use strict';

// The summary for the WhatsApp group: text only, only the remainders, only for those allowed to see it.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const { summaryText } = require('../src/summary');
const d = require('../src/data');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
CONFIG.afterschoolDayRate = 30;
CONFIG.mealPriceDay = 20;
CONFIG.englishLessonPrice = 20;
CONFIG.englishDay = 3; // miercuri
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi 3 dec; 2 dec = miercuri

const row = (over) => ({
  name: 'Popescu Ana',
  daysPresent: 2,
  portions: 1,
  englishLessons: 1,
  teacherBalance: 80,
  teacherPaid: 0,
  mealBalance: 20,
  mealPaid: 0,
  ...over,
});

test('the text has a title, the teacher section with detail and total', () => {
  const t = summaryText({
    rows: [row()],
    title: 'After School 1C Albinuțe',
    monthName: 'decembrie 2026',
    closed: true,
  });
  assert.match(t, /^\*After School 1C Albinuțe — decembrie 2026\*$/m);
  assert.match(t, /\*De dat învățătoarei \(cash\)\*/);
  assert.match(t, /• Popescu Ana — 80,00 lei \(2 zile \+ 1 lecție\)/);
  assert.match(t, /Total: 80,00 lei/);
  assert.match(t, /\*Masă \(transfer la părintele colector\)\*/);
  assert.match(t, /• Popescu Ana — 20,00 lei \(1 porție\)/);
  assert.ok(!/provizorii/.test(t), 'a closed month is not announced as provisional');
});

test('the open month says the amounts are provisional', () => {
  const t = summaryText({ rows: [row()], title: 'X', monthName: 'decembrie 2026', closed: false });
  assert.match(t, /_sume provizorii, până la închiderea lunii_/);
});

test('remainders are sent: whoever paid part appears with the remainder and with „a dat deja"', () => {
  const t = summaryText({
    rows: [row({ teacherBalance: 50, teacherPaid: 30, mealBalance: 0, mealPaid: 20 })],
    title: 'X',
    monthName: 'decembrie 2026',
    closed: false,
  });
  assert.match(t, /• Popescu Ana — 50,00 lei \(2 zile \+ 1 lecție, a dat deja 30,00 lei\)/);
  assert.match(t, /Total: 50,00 lei/);
  assert.ok(!/Masă \(transfer/.test(t), 'the meal section disappears when it is paid');
  assert.ok(!/20,00 lei \(1 porție\)/.test(t));
});

test('whole class paid: a single line, no empty lists', () => {
  const t = summaryText({
    rows: [row({ teacherBalance: 0, mealBalance: 0 })],
    title: 'X',
    monthName: 'decembrie 2026',
    closed: true,
  });
  assert.match(t, /Toți au achitat luna asta\. ✓/);
  assert.ok(!/Total:/.test(t));
});

test('no children: clearly says there is nothing to pay', () => {
  const t = summaryText({ rows: [], title: 'X', monthName: 'decembrie 2026', closed: false });
  assert.match(t, /Nicio sumă de plată luna asta\./);
});

test('names with * or _ do not break the WhatsApp formatting', () => {
  const t = summaryText({
    rows: [row({ name: '*Ionescu_ Radu' })],
    title: 'X',
    monthName: 'decembrie 2026',
    closed: true,
  });
  assert.match(t, /• Ionescu Radu — 80,00 lei/);
});

// ---- ruta: /api/rezumat ----

async function makeWorld() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 });
  d.writeDay(db, 1, '2026-12-03', { present: 1, meal_order: 0 });
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return { db, a };
}

test('the teacher gets the month text, with the real amounts from attendance', async () => {
  const { a } = await makeWorld();
  const r = await a.get('/api/rezumat?luna=2026-12');
  assert.strictEqual(r.status, 200);
  assert.match(r.body.text, /• Popescu Ana — 80,00 lei \(2 zile \+ 1 lecție\)/);
  assert.match(r.body.text, /• Popescu Ana — 20,00 lei \(1 porție\)/);
});

test('an ordinary parent does not see the class amounts (403)', async () => {
  const { db } = await makeWorld();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const bcrypt = require('bcryptjs');
  db.prepare(
    "INSERT INTO users(username, password_hash, name, role, child_id, state, created_at) VALUES('popescu',?, 'Parinte', 'parent', 1, 'active', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/api/rezumat?luna=2026-12');
  assert.strictEqual(r.status, 403);
});

test('without a session: 401, not text', async () => {
  const { db } = await makeWorld();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const r = await request(app).get('/api/rezumat?luna=2026-12');
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.body.text, undefined);
});

test('the button is on Plăți (teacher) and on the class report (collector)', async () => {
  const { a, db } = await makeWorld();
  assert.match((await a.get('/plati')).text, /data-rezumat data-luna="2026-12"/);

  const bcrypt = require('bcryptjs');
  db.prepare(
    "INSERT INTO users(username, password_hash, name, role, child_id, collector, state, created_at) VALUES('ionescu',?, 'Colector', 'parent', 1, 1, 'active', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const c = request.agent(app);
  await c.post('/login').type('form').send({ username: 'ionescu', password: 'parola12345' });
  assert.match((await c.get('/clasa')).text, /data-rezumat data-luna="2026-12"/);
});
