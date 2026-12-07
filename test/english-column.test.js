'use strict';

// Facturi + raportul printat (ecranele învățătoarei): Afterschool, Engleză, Învățătoare (= cele două, o singură plată),
// Masă, apoi Total (cu masa) — afișat discret, util părinților; banii învățătoarei sunt coloana Învățătoare.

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
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi; 1 dec liber, 2 dec miercuri

async function page(filePath) {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 });
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return (await a.get(filePath)).text;
}
const amountsFrom = (html) => [...html.matchAll(/([\d.]+,\d{2}) lei/g)].map((m) => m[1]);

// Ana: 2 zile × 30 = 60 afterschool, 1 lecție = 20 engleză → 80 învățătoare; 1 porție = 20 masă
for (const filePath of ['/facturi', '/facturi/print']) {
  test(`${filePath}: antet Afterschool, Engleză, Învățătoare, Masă, Total`, async () => {
    const t = await page(filePath);
    const headerRow = t.match(/<thead>[\s\S]*?<\/thead>/)[0];
    assert.match(headerRow, /Afterschool[\s\S]*Engleză[\s\S]*Învățătoare[\s\S]*Masă[\s\S]*Total/);
    assert.match(headerRow, /class="[^"]*col-total[^"]*"[^>]*>Total/, 'coloana Total e marcată ca secundară');
  });

  test(`${filePath}: rândul copilului — 60 + 20 = 80 învățătoare, 20 masă, 100 total`, async () => {
    const t = await page(filePath);
    const row = t.match(/<tr>\s*<td>Popescu Ana[\s\S]*?<\/tr>/)[0].replace(/<span class="det-mobil">[\s\S]*?<\/span>/, '');
    assert.deepStrictEqual(amountsFrom(row).slice(0, 5), ['60,00', '20,00', '80,00', '20,00', '100,00']);
  });

  test(`${filePath}: rândul de total are aceleași coloane`, async () => {
    const t = await page(filePath);
    const footer = t.match(/<tfoot>[\s\S]*?<\/tfoot>/)[0];
    assert.deepStrictEqual(amountsFrom(footer).slice(0, 5), ['60,00', '20,00', '80,00', '20,00', '100,00']);
  });
}

test('/facturi pe telefon: detaliul arată afterschool, engleză și masă', async () => {
  const t = await page('/facturi');
  assert.match(t, /class="det-mobil"[^]*?afterschool 60,00 lei · engleză 20,00 lei · masă 20,00 lei/);
});

test('/facturi: cardul de sus — Învățătoare, Masă și totalul lunii marcat „pentru părinți"', async () => {
  const t = await page('/facturi');
  const card = t.match(/<div class="totaluri card">\s*<div>\s*<span class="eticheta">Învățătoare[\s\S]*?<\/div>\s*<\/div>/)[0];
  assert.ok(card.includes('80,00 lei'));
  assert.ok(card.includes('afterschool + engleză'));
  assert.ok(card.includes('100,00 lei'));
  assert.ok(card.includes('pentru părinți'));
});

test('/facturi/print: rândul „Total general" e înapoi, cu explicația', async () => {
  const t = await page('/facturi/print');
  assert.match(t, /Total general[\s\S]*?100,00 lei/);
});

test('părintele vede în continuare totalul general', async () => {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 });
  const auth = require('../src/auth');
  db.prepare(`INSERT INTO users(username, password_hash, name, role, child_id, state, created_at)
     VALUES('popescu', ?, 'P', 'parent', 1, 'active', 'x')`).run(await auth.hashPassword('parola12345'));
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const p = request.agent(app);
  await p.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const t = (await p.get('/parinte')).text;
  assert.ok(t.includes('Total luna'));
  assert.ok(t.includes('100,00 lei'));
});
