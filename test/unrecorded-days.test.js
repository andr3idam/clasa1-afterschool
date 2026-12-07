'use strict';

// The warning „N zile cu program nu au nicio notare" must tell the truth.
// A day on which attendance was marked is recorded, even if it has no row in `days` (school/menu).
// This was a real bug: it only looked in `days`, so after a normal working day
// the teacher saw „3 zile fără notare" although she had marked all the children.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

// Thursday 4 December 2026. 1 Dec is a day off (calendar), so the school days are: 2, 3, 4.
const CLOCK = () => new Date('2026-12-04T12:00:00Z');

function makeWorld() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  const db = openDb(':memory:');
  return { db, config };
}

test('days without any attendance stay flagged', () => {
  const { db, config } = makeWorld();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  const { unrecorded, included } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(included, ['2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepStrictEqual(unrecorded, ['2026-12-02', '2026-12-03', '2026-12-04']);
});

test('a day with attendance marked is NOT „fără notare" anymore', () => {
  const { db } = makeWorld();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 });
  const { unrecorded } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(unrecorded, ['2026-12-03', '2026-12-04']);
});

test('all days marked (even with everyone absent) → no day flagged', () => {
  const { db } = makeWorld();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  for (const day of ['2026-12-02', '2026-12-03', '2026-12-04']) d.writeDay(db, 1, day, { present: 0, meal_order: 0 });
  const { unrecorded } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(unrecorded, []);
});

test('a day with menu/school recorded, but without attendance, is still recorded', () => {
  const { db } = makeWorld();
  d.applyCalendar(db, CLOCK());
  d.setMenu(db, '2026-12-03', 'Ciorbă', 1);
  const { unrecorded } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(unrecorded, ['2026-12-02', '2026-12-04']);
});

test('the banner disappears from Facturi once all days are marked', async () => {
  const { db, config } = makeWorld();
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });

  const before = await a.get('/facturi?luna=2026-12');
  assert.match(before.text, /3 zile cu program nu au nicio notare/);

  for (const day of ['2026-12-02', '2026-12-03', '2026-12-04']) d.writeDay(db, 1, day, { present: 1, meal_order: 1 });

  const after = await a.get('/facturi?luna=2026-12');
  assert.ok(!/3 zile cu program nu au nicio notare/.test(after.text), 'no false warning');
});
