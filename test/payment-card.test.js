'use strict';

// Rândul din tabelul Plăți (teacher): answers „how much do I still have to collect from this child?".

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
const rand = (html) => html.match(/<tr class="plata[ "][\s\S]*?<!-- \/rand -->/)[0];

// Ana: afterschool 60 + English 20 = 80 to the teacher; meal 20; parent total 100
test('unpaid: rest 80,00 lei + the „Achitat" button; afterschool + English detail; without the total of 100', async () => {
  const { a } = await build();
  const page = (await a.get('/plati')).text;
  const c = rand(page);
  assert.match(c, /<td class="r rest"><strong>80,00 lei<\/strong><\/td>/);
  assert.match(c, /class="pastila datorie">De încasat</);
  assert.match(c, /data-plata="cash"[^>]*>Achitat</);
  assert.ok(!/Cash primit|Transfer primit/.test(c));
  assert.match(c, /afterschool 60,00 lei[\s\S]*?incl\. engleză 20,00 lei/);
  assert.ok(!c.includes('100,00 lei'), 'the parent total is not on the teacher row');
  assert.ok(!/PLĂTIT|plătit 0,00/.test(c), 'no „plătit 0,00"');
});

test('partially paid: the „Parțial" pill, remainder 50,00 lei, the button stays', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  const c = rand((await a.get('/plati')).text);
  assert.match(c, /<td class="r rest"><strong>50,00 lei<\/strong><\/td>/);
  assert.match(c, /class="pastila partial">Parțial</);
  assert.match(c, /data-plata="cash"[^>]*>Achitat</);
});

test('paid: „✓ Achitat", rest 0,00 lei, no button', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 80, method: 'cash' });
  const c = rand((await a.get('/plati')).text);
  assert.match(c, /✓ Achitat/);
  assert.match(c, /0,00 lei/);
  assert.ok(!c.includes('data-plata="cash"'));
});

test('meal: its column, with the amount and where it is paid', async () => {
  const { a } = await build();
  const c = rand((await a.get('/plati')).text);
  assert.match(c, /<td class="r col-det masa">[\s\S]*?20,00 lei[\s\S]*?la colector/);
});

test('structure: state on the row + pill, col-det on th and td, payment button in its own cell', async () => {
  const { a, csrf, fid } = await build();
  let page = (await a.get('/plati')).text;
  let c = rand(page);
  assert.match(c, /class="plata stare-datorie"/);
  assert.match(c, /class="pastila datorie">De încasat</);
  assert.match(page, /<th class="r col-det">Afterschool<\/th>/);
  assert.match(c, /<td class="r col-det afterschool">/);
  assert.match(page, /<th class="r col-det">Masă<\/th>/);
  assert.match(c, /<td class="r col-det masa">/);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  page = (await a.get('/plati')).text;
  c = rand(page);
  assert.match(c, /class="plata stare-partial"/);
  assert.match(c, /class="pastila partial">Parțial</);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 50, method: 'cash' });
  page = (await a.get('/plati')).text;
  c = rand(page);
  assert.match(c, /class="plata stare-achitat"/);
  assert.match(c, /class="pastila ok">✓ Achitat</);
});

test('the detail row keeps colspan="7" on every viewport and the history is collapsed under „Încasări (n)"', async () => {
  const { a, csrf, fid } = await build();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 30, method: 'cash' });
  const c = rand((await a.get('/plati')).text);
  assert.ok(/<tr class="detalii">\s*<td colspan="7">/.test(c), 'detail row spans all 7 columns');
  assert.match(c, /<details class="istoric">\s*<summary>Încasări \(1\)<\/summary>/);
  const page2 = (await a.get('/plati')).text;
  assert.ok(
    /<tr class="plata[^"]*"[^>]*>[\s\S]*?<\/tr>\s*<tr class="detalii">/.test(page2),
    'the detail row is always the immediate sibling of its data row (the filter hides it by adjacency)'
  );
  assert.match(c, /3 decembrie · 30,00 lei cash/);
  assert.ok(c.includes('data-corectie="1"'), 'the correction stays');
  assert.ok(!/colspan="4"|colspan="5"|colspan="6"/.test(c), 'no mobile-conditional colspan');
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
  const c = rand((await a.get('/plati')).text);
  assert.ok(!/engleză/.test(c));
});

test('sorted rest-descending: the child with the bigger rest comes first, even before "A" alphabetically', async () => {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Zaharia Bogdan', 1, 'x')").run(); // alphabetical first
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Aldea Cristina', 1, 'x')").run(); // will owe less
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 0 });
  d.writeDay(db, 2, '2026-12-02', { present: 1, meal_order: 0 });
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  await a.get('/plati'); // creates the provisional invoices for both children
  const fid2 = db.prepare("SELECT id FROM children WHERE name = 'Aldea Cristina'").get().id;
  const inv2 = db.prepare(`SELECT id FROM invoices WHERE child_id = ${fid2}`).get().id;
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: inv2, amount: 30, method: 'cash' });
  const html = (await a.get('/plati')).text;
  assert.ok(html.indexOf('Zaharia Bogdan') < html.indexOf('Aldea Cristina'), 'bigger rest first, alphabetical second');
  const gz = html.match(/<tr class="plata[\s\S]*?Aldea Cristina[\s\S]*?<\/tr>/)[0];
  assert.match(gz, /data-de-incasat="1"/, 'the partially paid child is still due');
});
