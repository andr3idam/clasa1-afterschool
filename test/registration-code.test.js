'use strict';

// Children's names are not visible without the class code. Registration has two steps:
// 1) the class code; 2) only after a correct code, the list of children and the rest of the form.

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

test('GET /inregistrare shows no child name', async () => {
  const { app } = await build();
  const r = await request(app).get('/inregistrare');
  assert.strictEqual(r.status, 200);
  assert.ok(!hasName(r.text), 'without code: no name');
  assert.ok(r.text.includes('name="classroomCode"'));
  assert.ok(!r.text.includes('name="child_id"'), 'without code: no list of children');
});

test('wrong code: still no names', async () => {
  const { app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'GRESIT' });
  assert.strictEqual(r.status, 400);
  assert.ok(!hasName(r.text));
  assert.ok(r.text.includes('Codul clasei nu e corect'));
});

test('wrong code in the full form: the response contains no names', async () => {
  const { app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'GRESIT',
    username: 'popescu',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(!hasName(r.text));
});

test('correct code: the list of children appears, with the code kept in the form', async () => {
  const { app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'albine7' });
  assert.strictEqual(r.status, 200);
  assert.ok(hasName(r.text));
  assert.ok(r.text.includes('name="child_id"'));
  assert.match(r.text, /type="hidden" name="classroomCode" value="albine7"/);
});

test('correct code + full form: the request is registered', async () => {
  const { db, app } = await build();
  const r = await request(app).post('/inregistrare').type('form').send({
    classroomCode: 'ALBINE7',
    username: 'popescu',
    name: 'Mama',
    child_id: 1,
    password: 'parola12345',
  });
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('Cererea a fost trimisă'));
  assert.strictEqual(db.prepare("SELECT state FROM users WHERE username = 'popescu'").get().state, 'pending');
});

test('too many wrong codes from the same IP: 429, and the good code is refused for a while', async () => {
  const { app } = await build();
  for (let i = 0; i < 10; i++) {
    const r = await request(app)
      .post('/inregistrare')
      .type('form')
      .send({ classroomCode: 'X' + i });
    assert.strictEqual(r.status, 400);
  }
  const blocked = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'X10' });
  assert.strictEqual(blocked.status, 429);
  const validAfterWrong = await request(app).post('/inregistrare').type('form').send({ classroomCode: 'ALBINE7' });
  assert.strictEqual(validAfterWrong.status, 429);
  assert.ok(!hasName(validAfterWrong.text));
});
