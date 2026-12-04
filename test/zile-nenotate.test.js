'use strict';

// Avertismentul „N zile cu program nu au nicio notare" trebuie să spună adevărul.
// O zi în care s-a marcat prezența e notată, chiar dacă nu are rând în `zile` (școală/meniu).
// Aici a fost un bug real: se uita doar în `zile`, deci după o zi normală de muncă
// învățătoarea vedea „3 zile fără notare" deși marcase toți copiii.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const d = require('../src/data');

// Joi 4 decembrie 2026. 1 dec e liber (calendar), deci zile cu program: 2, 3, 4.
const CLOCK = () => new Date('2026-12-04T12:00:00Z');

function lume() {
  const config = incarcaConfig(null);
  config.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
  const db = openDb(':memory:');
  return { db, config };
}

test('zilele fără nicio prezență rămân semnalate', () => {
  const { db, config } = lume();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  const { nenotate, incluse } = d.zileLuniiPentruCalcul(db, '2026-12', CLOCK());
  assert.deepStrictEqual(incluse, ['2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepStrictEqual(nenotate, ['2026-12-02', '2026-12-03', '2026-12-04']);
});

test('o zi cu prezență marcată NU mai e „fără notare"', () => {
  const { db } = lume();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  d.scrieZi(db, 1, '2026-12-02', { prezent: 1, comanda: 1 });
  const { nenotate } = d.zileLuniiPentruCalcul(db, '2026-12', CLOCK());
  assert.deepStrictEqual(nenotate, ['2026-12-03', '2026-12-04']);
});

test('toate zilele marcate (chiar și cu toții absenți) → nicio zi semnalată', () => {
  const { db } = lume();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  for (const zi of ['2026-12-02', '2026-12-03', '2026-12-04']) d.scrieZi(db, 1, zi, { prezent: 0, comanda: 0 });
  const { nenotate } = d.zileLuniiPentruCalcul(db, '2026-12', CLOCK());
  assert.deepStrictEqual(nenotate, []);
});

test('o zi cu meniu/școală notată, dar fără prezență, e tot notată', () => {
  const { db } = lume();
  d.aplicaCalendar(db, CLOCK());
  d.seteazaMeniu(db, '2026-12-03', 'Ciorbă', 1);
  const { nenotate } = d.zileLuniiPentruCalcul(db, '2026-12', CLOCK());
  assert.deepStrictEqual(nenotate, ['2026-12-02', '2026-12-04']);
});

test('bannerul dispare de pe Facturi după ce toate zilele sunt marcate', async () => {
  const { db, config } = lume();
  await seedInvatatoare(db, config);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });

  const inainte = await a.get('/facturi?luna=2026-12');
  assert.match(inainte.text, /3 zile cu program nu au nicio notare/);

  for (const zi of ['2026-12-02', '2026-12-03', '2026-12-04']) d.scrieZi(db, 1, zi, { prezent: 1, comanda: 1 });

  const dupa = await a.get('/facturi?luna=2026-12');
  assert.ok(!/3 zile cu program nu au nicio notare/.test(dupa.text), 'fără avertisment fals');
});
