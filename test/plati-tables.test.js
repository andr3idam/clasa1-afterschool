'use strict';

// Plăți is two ruled tables, one per pocket. The money contracts the rest of the app (and the inline
// script) rely on must survive the move from cards to rows.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

async function teacherWithInvoice() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  config.afterschoolDayRate = 30;
  config.mealPriceDay = 20;
  config.englishLessonPrice = 0;
  const db = openDb(':memory:');
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Ionescu Bogdan', 1, 'x')").run();
  const clock = () => new Date('2026-12-09T10:00:00Z');
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock });
  const agent = request.agent(app);
  await agent.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await agent.get('/azi');
  const csrf = /data-csrf="([^"]+)"/.exec(page.text)[1];
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ date: '2026-12-09', childId: 1, field: 'meal_order', value: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ month: '2026-12', confirmRemainingDays: 1 });
  return { agent, app, csrf, db };
}

test('Plati is two ruled tables, one per pocket', async () => {
  const { agent } = await teacherWithInvoice();
  const page = await agent.get('/plati?luna=2026-12');
  assert.match(page.text, /<table class="tabel tabel-plati"/, 'teacher pocket table');
  assert.match(page.text, /<table class="tabel tabel-masa"/, 'meal pocket table');
  assert.match(page.text, /class="pr pr-masa"[\s\S]*?la colector/, 'the meal table keeps the collector hint');
});

test('one collect button per payable row, and the row carries the tap state', async () => {
  const { agent } = await teacherWithInvoice();
  const page = await agent.get('/plati?luna=2026-12');
  assert.strictEqual((page.text.match(/data-plata="/g) || []).length, 2, 'one per payable child');
  assert.match(page.text, /<tr[^>]*data-plata-row="1"/, 'the payable row is the tap target');
  assert.match(page.text, /<tr[^>]*data-rest="\d/, 'the row carries the balance for the dialog');
});

test('a button click cannot double-fire: the row handler ignores buttons', async () => {
  const { agent } = await teacherWithInvoice();
  const page = await agent.get('/plati?luna=2026-12');
  assert.match(page.text, /if \(ev\.target\.closest\('button'\)\) return;/, 'guard is present');
  assert.strictEqual((page.text.match(/tr\[data-plata-row\]/g) || []).length, 1, 'one delegated binding');
});
test('the filter hides a child history row with its own row', async () => {
  const { agent, csrf, db } = await teacherWithInvoice();
  const fid = db.prepare('SELECT id FROM invoices').get().id;
  await agent.post('/api/plata').set('x-csrf-token', csrf).send({ invoiceId: fid, amount: 10, method: 'cash' });
  const page = await agent.get('/plati?luna=2026-12');
  const hist = /<tr class="istoric-rind"[^>]*>/.exec(page.text)[0];
  assert.match(hist, /data-de-incasat="(0|1)"/, 'the history row travels with its parent state');
  const js = (await agent.get('/app.js')).text;
  assert.match(js, /querySelectorAll\('\[data-de-incasat\]'\)/, 'the filter targets every row that carries the state');
});

test('the stylesheet keeps the untouched card chrome for /clasa and clears the table layout', async () => {
  const { app } = await teacherWithInvoice();
  const css = (await request(app).get('/app.css')).text;
  assert.match(css, /div\.plata\s*\{[^}]*background:\s*var\(--card\)/, 'the collector screen still gets cards');
  assert.match(css, /\.pr\.pr-masa\s*\{\s*display:\s*block/, 'the meal table is not squeezed into a grid cell');
  assert.match(css, /\.pay\s*\{[^}]*min-height:\s*44px/, 'the action button meets the 44px target');
});
