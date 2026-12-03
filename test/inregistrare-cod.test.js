'use strict';

// Numele copiilor nu se văd fără codul clasei. Înregistrarea are doi pași:
// 1) codul clasei; 2) abia după un cod corect, lista copiilor și restul formularului.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const CONFIG = incarcaConfig(null);
CONFIG.codClasa = 'ALBINE7';

async function construieste() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Ionescu Mihai', 1, 'x')").run();
  return { db, app: createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's' }) };
}

const areNume = (t) => /Popescu Ana|Ionescu Mihai/.test(t);

test('GET /inregistrare nu arată niciun nume de copil', async () => {
  const { app } = await construieste();
  const r = await request(app).get('/inregistrare');
  assert.strictEqual(r.status, 200);
  assert.ok(!areNume(r.text), 'fără cod: niciun nume');
  assert.ok(r.text.includes('name="codClasa"'));
  assert.ok(!r.text.includes('name="copil_id"'), 'fără cod: nicio listă de copii');
});

test('cod greșit: tot fără nume', async () => {
  const { app } = await construieste();
  const r = await request(app).post('/inregistrare').type('form').send({ codClasa: 'GRESIT' });
  assert.strictEqual(r.status, 400);
  assert.ok(!areNume(r.text));
  assert.ok(r.text.includes('Codul clasei nu e corect'));
});

test('cod greșit în formularul complet: răspunsul nu conține nume', async () => {
  const { app } = await construieste();
  const r = await request(app).post('/inregistrare').type('form').send({
    codClasa: 'GRESIT', utilizator: 'popescu', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(!areNume(r.text));
});

test('cod corect: apare lista copiilor, cu codul păstrat în formular', async () => {
  const { app } = await construieste();
  const r = await request(app).post('/inregistrare').type('form').send({ codClasa: 'albine7' });
  assert.strictEqual(r.status, 200);
  assert.ok(areNume(r.text));
  assert.ok(r.text.includes('name="copil_id"'));
  assert.match(r.text, /type="hidden" name="codClasa" value="albine7"/);
});

test('cod corect + formular complet: cererea se înregistrează', async () => {
  const { db, app } = await construieste();
  const r = await request(app).post('/inregistrare').type('form').send({
    codClasa: 'ALBINE7', utilizator: 'popescu', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('Cererea a fost trimisă'));
  assert.strictEqual(db.prepare("SELECT stare FROM utilizatori WHERE nume_utilizator = 'popescu'").get().stare, 'in_asteptare');
});

test('prea multe coduri greșite de pe același IP: 429, și codul bun e refuzat o vreme', async () => {
  const { app } = await construieste();
  for (let i = 0; i < 10; i++) {
    const r = await request(app).post('/inregistrare').type('form').send({ codClasa: 'X' + i });
    assert.strictEqual(r.status, 400);
  }
  const blocat = await request(app).post('/inregistrare').type('form').send({ codClasa: 'X10' });
  assert.strictEqual(blocat.status, 429);
  const chiarSiBun = await request(app).post('/inregistrare').type('form').send({ codClasa: 'ALBINE7' });
  assert.strictEqual(chiarSiBun.status, 429);
  assert.ok(!areNume(chiarSiBun.text));
});
