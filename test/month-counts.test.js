'use strict';

// The month screen shows, for every marked day, the number of children present BEFORE the
// number of portions ("2·2"). A child with no row counts as present, so the figure is
// active children minus the "absent" rows.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
const CLOCK = () => new Date('2026-12-10T12:00:00Z');

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  for (const nume of ['Popescu Ana', 'Ionescu Radu', 'Marin Dan']) {
    db.prepare("INSERT INTO children(name, active, created_at) VALUES(?, 1, 'x')").run(nume);
  }
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return { db, a };
}

test('luna: copii prezenți înaintea porțiilor, pe fiecare zi notată', async () => {
  const { db, a } = await build();
  const [ana, radu, dan] = d.listChildren(db);

  // 3 decembrie: Ana absentă, Radu și Dan prezenți, amândoi cu masă
  d.setDay(db, '2026-12-03', { school: 1 }, 1); // zi cu program
  d.writeDay(db, ana.id, '2026-12-03', { present: 0, meal_order: 0 });
  d.writeDay(db, radu.id, '2026-12-03', { present: 1, meal_order: 1 });
  d.writeDay(db, dan.id, '2026-12-03', { present: 1, meal_order: 1 });

  const r = await a.get('/luna?luna=2026-12');
  assert.strictEqual(r.status, 200);
  assert.match(
    r.text,
    /class="cifre" title="2 copii prezenți · 2 porții"><span class="copii">2<\/span><span class="sep">·<\/span><span class="por">2<\/span>/,
    'ziua 3 arată 2 prezenți · 2 porții'
  );

  // o zi fără nicio însemnare nu afișează cifre
  const fara = /data-copil|2026-12-04/.test(r.text);
  assert.ok(fara, 'pagina are zilele lunii');
  assert.doesNotMatch(r.text, /title="3 copii prezenți · 0 porții"/);
});
