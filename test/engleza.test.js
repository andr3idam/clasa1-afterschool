'use strict';

// Engleza: 20 lei pe lecție, miercurea, pentru fiecare copil prezent într-o zi cu program.
// Intră în totalul de afterschool (cash la învățătoare).

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { calculeazaFactura } = require('../src/calc');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const d = require('../src/data');

const zi = (data, prezent = 1, comanda = 0) => ({ data, scoala: 1, prezent, comanda });
const ENG = { pret: 20, ziSaptamana: 3 };

test('calc: o miercuri prezentă = o lecție de engleză, adunată la afterschool', () => {
  // 1 dec 2026 = marți, 2 dec = miercuri, 3 dec = joi
  const f = calculeazaFactura([zi('2026-12-01'), zi('2026-12-02'), zi('2026-12-03')], 30, 20, ENG);
  assert.strictEqual(f.zilePrezente, 3);
  assert.strictEqual(f.lectiiEngleza, 1);
  assert.strictEqual(f.totalEngleza, 20);
  assert.strictEqual(f.totalAfterschool, 3 * 30 + 20);
  assert.strictEqual(f.total, 110);
});

test('calc: absent miercuri = fără engleză', () => {
  const f = calculeazaFactura([zi('2026-12-02', 0)], 30, 20, ENG);
  assert.strictEqual(f.lectiiEngleza, 0);
  assert.strictEqual(f.totalAfterschool, 0);
});

test('calc: miercuri fără program (vacanță) = fără engleză', () => {
  const f = calculeazaFactura([{ data: '2026-12-23', scoala: 0, prezent: 1, comanda: 0 }], 30, 20, ENG);
  assert.strictEqual(f.lectiiEngleza, 0);
});

test('calc: fără opțiunea de engleză, calculul rămâne cel vechi', () => {
  const f = calculeazaFactura([zi('2026-12-02')], 30, 20);
  assert.strictEqual(f.lectiiEngleza, 0);
  assert.strictEqual(f.totalAfterschool, 30);
});

test('calc: decembrie 2026 până la vacanță: 3 miercuri (2, 9, 16)', () => {
  const zile = [];
  for (let i = 1; i <= 22; i++) {
    const data = '2026-12-' + String(i).padStart(2, '0');
    const dz = new Date(data + 'T12:00:00Z').getUTCDay();
    if (dz !== 0 && dz !== 6) zile.push(zi(data));
  }
  const f = calculeazaFactura(zile, 30, 20, ENG);
  assert.strictEqual(f.lectiiEngleza, 3);
  assert.strictEqual(f.totalEngleza, 60);
});

test('config: pretEnglezaLectie implicit 20, ziEngleza implicit miercuri; valorile greșite opresc pornirea', () => {
  const c = incarcaConfig(null);
  assert.strictEqual(c.pretEnglezaLectie, 20);
  assert.strictEqual(c.ziEngleza, 3);
  const fs = require('fs');
  const f = require('path').join(require('os').tmpdir(), `c1-eng-${process.pid}.json`);
  fs.writeFileSync(f, JSON.stringify({ codClasa: 'ABCD', ziEngleza: 9 }));
  try { assert.throws(() => incarcaConfig(f), /ziEngleza/); } finally { fs.unlinkSync(f); }
});

// ---- integrare ----
const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
CONFIG.tarifAfterschoolZi = 30;
CONFIG.pretMasaZi = 20;
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi

async function construieste() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Ionescu Mihai', 1, 'x')").run();
  d.scrieZi(db, 2, '2026-12-02', { prezent: 0, comanda: 0 }); // Mihai absent miercuri
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  return { db, a, csrf };
}

test('luna în curs: engleza intră în totalul de afterschool doar la cine a fost miercuri', async () => {
  const { db } = await construieste();
  const s = d.stareLuna(db, CONFIG, '2026-12', CLOCK());
  const ana = s.randuri.find((r) => r.nume === 'Popescu Ana');
  const mihai = s.randuri.find((r) => r.nume === 'Ionescu Mihai');
  assert.strictEqual(ana.lectiiEngleza, 1);
  // 1 decembrie e zi liberă legală: zilele cu program până azi (joi 3) sunt 2 și 3 decembrie
  assert.strictEqual(ana.totalAfterschool, 2 * 30 + 20);
  assert.strictEqual(mihai.lectiiEngleza, 0);
  assert.strictEqual(mihai.totalAfterschool, 1 * 30);
  assert.strictEqual(s.totaluri.lectiiEngleza, 1);
});

test('închiderea lunii păstrează lecțiile de engleză pe factură', async () => {
  const { db, a, csrf } = await construieste();
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const f = db.prepare("SELECT f.* FROM facturi f JOIN copii c ON c.id = f.copil_id WHERE c.nume = 'Popescu Ana'").get();
  assert.strictEqual(f.lectii_engleza, 1);
  assert.strictEqual(f.total_afterschool, 80);
  const s = d.stareLuna(db, CONFIG, '2026-12', CLOCK());
  assert.strictEqual(s.randuri.find((r) => r.nume === 'Popescu Ana').lectiiEngleza, 1);
});

test('plata cash la învățătoare acoperă și engleza (un singur buzunar)', async () => {
  const { db, a, csrf } = await construieste();
  await a.get('/plati');
  const f = db.prepare("SELECT f.id FROM facturi f JOIN copii c ON c.id = f.copil_id WHERE c.nume = 'Popescu Ana'").get();
  const r = await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 80, metoda: 'cash' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.restInvatatoare, 0);
});

test('ecranele arată engleza: Facturi, Plăți, părinte (fără undefined/NaN)', async () => {
  const { db, a } = await construieste();
  for (const p of ['/facturi', '/plati', '/facturi/print']) {
    const r = await a.get(p);
    assert.ok(/[Ee]ngleză/.test(r.text), p + ' arată engleza');
    assert.ok(!/undefined|NaN/.test(r.text), p);
  }
  const auth = require('../src/auth');
  db.prepare(
    `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la)
     VALUES('popescu', ?, 'P', 'parinte', 1, 'activ', 'x')`
  ).run(await auth.hashParola('parola12345'));
  const p = request.agent(a.app);
  await p.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pag = await p.get('/parinte');
  assert.ok(/Engleză/.test(pag.text), 'părintele vede engleza');
  assert.ok(pag.text.includes('80,00 lei'), 'totalul de afterschool include engleza');
  assert.ok(!/undefined|NaN/.test(pag.text));
});
