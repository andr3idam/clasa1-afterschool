'use strict';

// Avertismentul „N zile cu program nu au nicio notare" trebuie să spună adevărul.
// O zi în care s-a marcat prezența e notată, chiar dacă nu are rând în `zile` (școală/meniu).
// Aici a fost un bug real: se uita doar în `zile`, deci după o zi normală de muncă
// învățătoarea vedea „3 zile fără notare" deși marcase toți copiii.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

// Joi 4 decembrie 2026. 1 dec e liber (calendar), deci zile cu program: 2, 3, 4.
const CLOCK = () => new Date('2026-12-04T12:00:00Z');

function makeWorld() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  const db = openDb(':memory:');
  return { db, config };
}

test('zilele fără nicio prezență rămân semnalate', () => {
  const { db, config } = makeWorld();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  const { unrecorded, included } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(included, ['2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepStrictEqual(unrecorded, ['2026-12-02', '2026-12-03', '2026-12-04']);
});

test('o zi cu prezență marcată NU mai e „fără notare"', () => {
  const { db } = makeWorld();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  d.writeDay(db, 1, '2026-12-02', { present: 1, meal_order: 1 });
  const { unrecorded } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(unrecorded, ['2026-12-03', '2026-12-04']);
});

test('toate zilele marcate (chiar și cu toții absenți) → nicio zi semnalată', () => {
  const { db } = makeWorld();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  d.applyCalendar(db, CLOCK());
  for (const day of ['2026-12-02', '2026-12-03', '2026-12-04']) d.writeDay(db, 1, day, { present: 0, meal_order: 0 });
  const { unrecorded } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(unrecorded, []);
});

test('o zi cu meniu/școală notată, dar fără prezență, e tot notată', () => {
  const { db } = makeWorld();
  d.applyCalendar(db, CLOCK());
  d.setMenu(db, '2026-12-03', 'Ciorbă', 1);
  const { unrecorded } = d.daysForCalculation(db, '2026-12', CLOCK());
  assert.deepStrictEqual(unrecorded, ['2026-12-02', '2026-12-04']);
});

test('bannerul dispare de pe Facturi după ce toate zilele sunt marcate', async () => {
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
  assert.ok(!/3 zile cu program nu au nicio notare/.test(after.text), 'fără avertisment fals');
});
