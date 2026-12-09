'use strict';

// The teacher's money table on Plăți: answers „how much do I still have to collect from this child?".
// Design change (paper & ink, phase 1): cards became two ruled tables — one per pocket. The amounts,
// the labels and the actions stayed; only the container changed.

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
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // 2 school days (2, 3 Dec), 2 Dec = Wednesday

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 }); // 1 portion
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  await a.get('/plati');
  const fid = db.prepare('SELECT id FROM invoices').get().id;
  return { db, a, csrf, fid };
}

/** the teacher-pocket table only, so meal amounts cannot satisfy a teacher assertion */
const teacherTable = (html) => html.match(/<table class="tabel tabel-plati[\s\S]*?<\/table>/)[0];
/** the child's own row, so the Total column or tfoot cannot satisfy a Rest assertion */
const row = (html) => html.match(/<tr class="plata[^]*?<\/tr>/)[0];
const mealTable = (html) => html.match(/<div class="pr pr-masa">[\s\S]*?<\/table>/)[0];

// Ana: afterschool 60 + English 20 = 80 to the teacher; meal 20; parent total 100
test('unpaid: rest 80,00 with the „Achitat" button and the afterschool + English split', async () => {
  const { a } = await build();
  const t = teacherTable((await a.get('/plati')).text);
  assert.match(row(t), /class="r num amount">80,00 lei</);
  assert.match(t, /data-plata="cash"[^>]*>Achitat</);
  assert.ok(!/Cash primit|Transfer primit/.test(t));
  assert.match(t, /afterschool 60,00 lei \+ engleză 20,00 lei/);
  assert.ok(!t.includes('100,00 lei'), 'the parent total stays out of the teacher table');
});

test('partially paid: the remainder, what was given, and the button stays', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  const t = teacherTable((await a.get('/plati')).text);
  assert.match(row(t), /class="r num amount">50,00 lei</);
  assert.match(t, /data-plata="cash"[^>]*>Achitat</);
  assert.match(t, /a dat deja 30,00 lei/);
  assert.match(t, /class="plata stare-partial"/);
});

test('paid: zero rest, the achitat state, no button', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 80, method: 'cash' });
  const t = teacherTable((await a.get('/plati')).text);
  assert.match(t, /class="plata stare-achitat"/);
  assert.match(row(t), /class="micro ok">achitat</);
  assert.match(row(t), /class="r num amount">0,00 lei</, 'the paid row shows zero, not the total');
  assert.ok(!t.includes('data-plata="cash"'));
});

test('meal: its own table, with the amount and where it is paid', async () => {
  const { a } = await build();
  const m = mealTable((await a.get('/plati')).text);
  assert.match(m, /la colector/);
  assert.match(m, /20,00/);
  assert.match(m, /neplătit/);
});

test('structure: the row carries the state, columns line up, the total is in the foot', async () => {
  const { a, csrf, fid } = await build();
  let html = (await a.get('/plati')).text;
  assert.match(teacherTable(html), /<tr class="plata stare-datorie"/);
  assert.match(teacherTable(html), /<tfoot>[\s\S]*?80,00/);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  html = (await a.get('/plati')).text;
  assert.match(teacherTable(html), /class="plata stare-partial"/);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 50, method: 'cash' });
  html = (await a.get('/plati')).text;
  assert.match(teacherTable(html), /class="plata stare-achitat"/);
});

test('the history is collapsed under „Încasări (n)" and has the date', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  const html = (await a.get('/plati')).text;
  assert.match(html, /<details class="istoric">\s*<summary>Încasări \(1\)<\/summary>/);
  assert.match(html, /3 decembrie · 30,00 lei cash/);
  assert.ok(html.includes('data-corectie="1"'), 'the correction stays');
});

test('without English: the row does not mention English', async () => {
  const db = openDb(':memory:');
  const cfg = { ...CONFIG, englishLessonPrice: 0 };
  await seedTeacher(db, cfg);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  const app = createApp({ db, config: cfg, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  assert.ok(!/engleză/.test(teacherTable((await a.get('/plati')).text)));
});
