'use strict';

// Numele copiilor nu se văd fără codul clasei. Înregistrarea are doi pași:
// 1) codul clasei; 2) abia după un cod corect, lista copiilor și restul formularului.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);
CONFIG.classroomCode = 'ALBINE7';

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Ionescu Mihai', 1, 'x')").run();
  return { db, app: createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's' }) };
}

const hasName = (t) => /Popescu Ana|Ionescu Mihai/.test(t);

test('GET /inregistrare nu arată niciun nume de copil', async () => {
  const { app } = await build();
  const r = await request(app).get('/inregistrare');
  assert.strictEqual(r.status, 200);
  assert.ok(!hasName(r.text), 'fără cod: niciun nume');
  assert.ok(r.text.includes('name="classroomCode"'));
  assert.ok(!r.text.includes('name="child_id"'), 'fără cod: nicio listă de copii');
});

test('cod greșit: tot fără nume', async () => {
  const { app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'GRESIT' });
  assert.strictEqual(r.status, 400);
  assert.ok(!hasName(r.text));
  assert.ok(r.text.includes('Codul clasei nu e corect'));
});

test('cod greșit în formularul complet: răspunsul nu conține nume', async () => {
  const { app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'GRESIT', username: 'popescu', name: 'Mama', child_id: 1, password: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(!hasName(r.text));
});

test('cod corect: apare lista copiilor, cu codul păstrat în formular', async () => {
  const { app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'albine7' });
  assert.strictEqual(r.status, 200);
  assert.ok(hasName(r.text));
  assert.ok(r.text.includes('name="child_id"'));
  assert.match(r.text, /type="hidden" name="classroomCode" value="albine7"/);
});

test('cod corect + formular complet: cererea se înregistrează', async () => {
  const { db, app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'ALBINE7', username: 'popescu', name: 'Mama', child_id: 1, password: 'parola12345',
  });
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('Cererea a fost trimisă'));
  assert.strictEqual(db.prepare("SELECT state FROM users WHERE username = 'popescu'").get().state, 'pending');
});

test('prea multe coduri greșite de pe același IP: 429, și codul bun e refuzat o vreme', async () => {
  const { app } = await build();
  for (let i = 0; i < 10; i++) {
    const r = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'X' + i });
    assert.strictEqual(r.status, 400);
  }
  const blocked = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'X10' });
  assert.strictEqual(blocked.status, 429);
  const validAfterWrong = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'ALBINE7' });
  assert.strictEqual(validAfterWrong.status, 429);
  assert.ok(!hasName(validAfterWrong.text));
});
