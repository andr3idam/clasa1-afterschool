'use strict';

// "Azi" after the terracotta redesign: the day summary (total, present, meals, save state),
// one card per child with two segmented controls, and the explicit /azi/set route the
// segments post to without JS.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
CONFIG.afterschoolDayRate = 50;
CONFIG.mealPriceDay = 32;
CONFIG.englishLessonPrice = 20;
CONFIG.englishDay = 3; // Wednesday

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-16T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await a.get('/azi?data=2026-12-02');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  return { db, a, csrf };
}

test('the day summary shows the total, the counts and the save state', async () => {
  const { a } = await build();
  const t = (await a.get('/azi?data=2026-12-02')).text; // Wednesday: English day
  const strip = t.slice(t.indexOf('<div class="sinteza">'), t.indexOf('<div class="lista"'));
  assert.match(strip, /Total zi/);
  assert.match(strip, /id="c-total">70,00 lei</); // 50 afterschool + 20 English, no meal
  assert.match(strip, /id="c-prezenti">1</);
  assert.match(strip, /id="c-portii">0</);
  assert.match(strip, /id="stare-salvare"[^>]*data-stare="salvat"[^>]*>Salvat ✓</);
});

test('each child gets two segmented controls with the current state pressed', async () => {
  const { a } = await build();
  const t = (await a.get('/azi?data=2026-12-02')).text;
  const row = t.match(/<form class="rind"[\s\S]*?<\/form>/)[0];
  assert.match(row, /class="seg prezent"[^>]*aria-pressed="true"/);
  assert.match(row, /class="seg absent"[^>]*aria-pressed="false"/);
  assert.match(row, /class="seg masa"[^>]*aria-pressed="false"/);
  assert.match(row, /class="seg acasa"[^>]*aria-pressed="true"/);
  assert.match(row, />🏠 De acasă</);
  assert.match(row, /data-cost>70,00 lei</);
  assert.match(t, /<details class="explicatie">/);
});

test('a present child with a meal costs rate + meal; on a non-English day no lesson price', async () => {
  const { a, csrf, db } = await build();
  await a.post('/azi/set').type('form').send({ _csrf: csrf, date: '2026-12-03', childId: 1, set: 'meal' });
  const row = db.prepare("SELECT * FROM attendance WHERE child_id = 1 AND date = '2026-12-03'").get();
  assert.strictEqual(row.meal_order, 1);
  const t = (await a.get('/azi?data=2026-12-03')).text; // Thursday
  assert.match(t, /id="c-total">82,00 lei</); // 50 + 32
  assert.match(t, /data-cost>82,00 lei</);
});

test('/azi/set writes the explicit value the segment names', async () => {
  const { a, csrf, db } = await build();
  const set = (s) => a.post('/azi/set').type('form').send({ _csrf: csrf, date: '2026-12-02', childId: 1, set: s });
  const read = () => db.prepare("SELECT * FROM attendance WHERE child_id = 1 AND date = '2026-12-02'").get();

  let r = await set('absent');
  assert.strictEqual(r.status, 302);
  assert.strictEqual(read().present, 0);

  r = await set('present');
  assert.strictEqual(read().present, 1);

  await set('meal');
  assert.strictEqual(read().meal_order, 1);
  await set('no_meal');
  assert.strictEqual(read().meal_order, 0);
});

test('/azi/set refuses an unknown action and an absent child', async () => {
  const { a, csrf } = await build();
  const bad = await a.post('/azi/set').type('form').send({ _csrf: csrf, date: '2026-12-02', childId: 1, set: 'hack' });
  assert.strictEqual(bad.status, 400);
  const nobody = await a.post('/azi/set').type('form').send({ _csrf: csrf, date: '2026-12-02', childId: 999, set: 'present' });
  assert.strictEqual(nobody.status, 404);
});

test('an absent child: meal segments are disabled and the cost is a dash', async () => {
  const { a, csrf } = await build();
  await a.post('/azi/set').type('form').send({ _csrf: csrf, date: '2026-12-02', childId: 1, set: 'absent' });
  const t = (await a.get('/azi?data=2026-12-02')).text;
  const row = t.match(/<form class="rind"[\s\S]*?<\/form>/)[0];
  const meal = row.match(/<button[^>]*class="seg masa"[^>]*>/)[0];
  assert.match(meal, /disabled/);
  assert.match(row, /data-cost>—</);
  assert.match(t, /id="c-total">0,00 lei</);
});
