'use strict';

// Închiderea lunii curente cere confirmare cu zilele de program rămase;
// redeschiderea e permisă și cu plăți (plățile rămân, sumele se recalculează).

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
CONFIG.tarifAfterschoolZi = 30;
CONFIG.pretMasaZi = 20;
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi, 3 decembrie 2026

async function construieste() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  return { db, a, csrf };
}

test('zileRamase: zilele de program de după azi, fără weekend și vacanță', () => {
  const db = openDb(':memory:');
  const r = d.zileRamase(db, '2026-12', CLOCK());
  // 4–22 dec: zile lucrătoare până la vacanța de iarnă (calendarul Cluj 2026-2027)
  assert.ok(r.length > 0);
  assert.ok(!r.includes('2026-12-03'), 'azi nu e „rămasă\"');
  assert.ok(!r.includes('2026-12-05'), 'sâmbăta nu e zi de program');
  assert.ok(r.every((z) => d.scoalaImplicita(db, z) === 1));
  assert.deepStrictEqual(d.zileRamase(db, '2026-11', CLOCK()), [], 'luna trecută nu are zile rămase');
});

test('închiderea lunii curente fără confirmare: 409 cu numărul zilelor rămase', async () => {
  const { db, a, csrf } = await construieste();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.body.eroare, 'zile-ramase');
  assert.strictEqual(r.body.zileRamase, d.zileRamase(db, '2026-12', CLOCK()).length);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM luni WHERE inchisa = 1').get().n, 0);
});

test('închiderea lunii curente cu confirmare: se închide', async () => {
  const { db, a, csrf } = await construieste();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare("SELECT inchisa FROM luni WHERE luna = '2026-12'").get().inchisa, 1);
});

test('confirmarea vine și din formular („1\" text)', async () => {
  const { db, a, csrf } = await construieste();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).type('form').send({ luna: '2026-12', confirmaZileRamase: '1' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare("SELECT inchisa FROM luni WHERE luna = '2026-12'").get().inchisa, 1);
});

test('luna trecută se închide fără confirmare', async () => {
  const { a, csrf } = await construieste();
  const r = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });
  assert.strictEqual(r.status, 200);
});

test('ecranul Facturi arată zilele rămase pe butonul de închidere', async () => {
  const { db, a } = await construieste();
  const p = await a.get('/facturi');
  const n = d.zileRamase(db, '2026-12', CLOCK()).length;
  assert.ok(p.text.includes(`data-ramase="${n}"`));
});

test('redeschiderea cu plăți: luna se deschide, plățile rămân pe aceeași factură', async () => {
  const { db, a, csrf } = await construieste();
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-11'").get();
  const p = await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 30, metoda: 'cash' });
  assert.strictEqual(p.status, 200);

  const r = await a.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.plati, 1);
  assert.strictEqual(db.prepare("SELECT inchisa FROM luni WHERE luna = '2026-11'").get().inchisa, 0);
  const dupa = db.prepare("SELECT * FROM facturi WHERE luna = '2026-11'").get();
  assert.strictEqual(dupa.id, f.id, 'factura (cu plățile ei) nu se șterge');
  assert.strictEqual(dupa.provizoriu, 1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM plati WHERE factura_id = ?').get(f.id).n, 1);
});

test('după redeschidere sumele se recalculează, iar plata se vede în rest', async () => {
  const { db, a, csrf } = await construieste();
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-11'").get();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 30, metoda: 'cash' });
  await a.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });

  // o absență în luna redeschisă scade totalul cu un tarif
  const abs = await a.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-11-03', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(abs.status, 200);
  const stare = d.stareLuna(db, CONFIG, '2026-11', CLOCK());
  const rand = stare.randuri[0];
  assert.strictEqual(rand.totalAfterschool, f.total_afterschool - 30);
  assert.strictEqual(rand.platitInvatatoare, 30);
  assert.strictEqual(rand.restInvatatoare, f.total_afterschool - 60);

  // re-închiderea îngheață noile sume și păstrează plata
  const ri = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });
  assert.strictEqual(ri.status, 200);
  const final = db.prepare("SELECT * FROM facturi WHERE luna = '2026-11'").get();
  assert.strictEqual(final.id, f.id);
  assert.strictEqual(final.provizoriu, 0);
  assert.strictEqual(final.total_afterschool, f.total_afterschool - 30);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM plati WHERE factura_id = ?').get(f.id).n, 1);
});
