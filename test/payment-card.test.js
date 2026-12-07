'use strict';

// The card on Plăți (teacher): answers „how much do I still have to collect from this child?".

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
const card = (html) => html.match(/<div class="plata[ "][\s\S]*?<!-- \/plata -->/)[0];

// Ana: afterschool 60 + English 20 = 80 to the teacher; meal 20; parent total 100
test('unpaid: „De încasat 80,00 lei" + the „Achitat" button; afterschool + English detail; without the total of 100', async () => {
  const { a } = await build();
  const c = card((await a.get('/plati')).text);
  assert.match(c, /De încasat[\s\S]*?80,00 lei/);
  assert.match(c, /data-plata="cash"[^>]*>Achitat</);
  assert.ok(!/Cash primit|Transfer primit/.test(c));
  assert.match(c, /afterschool 60,00 lei \+ engleză 20,00 lei/);
  assert.ok(!c.includes('100,00 lei'), 'the parent total is not on the teacher card');
  assert.ok(!/PLĂTIT|plătit 0,00/.test(c), 'no „plătit 0,00"');
});

test('partially paid: the „Parțial" pill, remainder 50,00 lei, says how much was given, the button stays', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  const c = card((await a.get('/plati')).text);
  assert.match(c, /Parțial[\s\S]*?50,00 lei/);
  assert.match(c, /data-plata="cash"[^>]*>Achitat</);
  assert.match(c, /a dat deja 30,00 lei/);
});

test('paid: „✓ Achitat 80,00 lei", no button', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 80, method: 'cash' });
  const c = card((await a.get('/plati')).text);
  assert.match(c, /✓ Achitat[\s\S]*?80,00 lei/);
  assert.ok(!c.includes('data-plata="cash"'));
});

test('meal: its row, with the amount and where it is paid', async () => {
  const { a } = await build();
  const c = card((await a.get('/plati')).text);
  assert.match(c, /class="pr pr-masa"[\s\S]*?Masă[\s\S]*?la colector[\s\S]*?20,00 lei/);
});

test('structure: state on the card + pill, Învățătoare and Masă rows aligned', async () => {
  const { a, csrf, fid } = await build();
  let c = card((await a.get('/plati')).text);
  assert.match(c, /class="plata stare-datorie"/);
  assert.match(c, /class="pastila datorie">De încasat</);
  assert.match(c, /class="pr pr-inv[ "][\s\S]*?Învățătoare[\s\S]*?class="pr-suma"/);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  c = card((await a.get('/plati')).text);
  assert.match(c, /class="plata stare-partial"/);
  assert.match(c, /class="pastila partial">Parțial</);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 50, method: 'cash' });
  c = card((await a.get('/plati')).text);
  assert.match(c, /class="plata stare-achitat"/);
  assert.match(c, /class="pastila ok">✓ Achitat</);
});

test('the history is collapsed under „Încasări (n)" and has the date', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  const c = card((await a.get('/plati')).text);
  assert.match(c, /<details class="istoric">\s*<summary>Încasări \(1\)<\/summary>/);
  assert.match(c, /3 decembrie · 30,00 lei cash/);
  assert.ok(c.includes('data-corectie="1"'), 'the correction stays');
});

test('without English: the detail does not mention English', async () => {
  const db = openDb(':memory:');
  const cfg = { ...CONFIG, englishLessonPrice: 0 };
  await seedTeacher(db, cfg);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  const app = createApp({ db, config: cfg, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const c = card((await a.get('/plati')).text);
  assert.ok(!/engleză/.test(c));
});
