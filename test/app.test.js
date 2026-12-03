'use strict';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb, migreaza } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const auth = require('../src/auth');
const Database = require('better-sqlite3');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
CONFIG.tarifAfterschoolZi = 30;
CONFIG.pretMasaZi = 20;
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi, 3 decembrie 2026

async function construieste({ copii = [], parinti = [] } = {}) {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  for (const nume of copii) {
    db.prepare('INSERT INTO copii(nume, activ, creat_la) VALUES(?,1,?)').run(nume, new Date().toISOString());
  }
  for (const p of parinti) {
    const hash = await auth.hashParola(p.parola);
    db.prepare(
      `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, colector, stare, creat_la)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(p.utilizator, hash, p.nume || p.utilizator, 'parinte', p.copilId, p.colector ? 1 : 0, p.stare || 'activ', new Date().toISOString());
  }
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 'test-secret', clock: CLOCK, secureCookie: false });
  return { db, app };
}

async function loginInvatatoare(agent) {
  await agent.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const pagina = await agent.get('/azi');
  const m = pagina.text.match(/data-csrf="([^"]+)"/);
  return { csrf: m ? m[1] : '', pagina };
}

test('învățătoarea e creată la primul start și se poate autentifica pe nume de utilizator', async () => {
  const { db, app } = await construieste();
  const agent = request.agent(app);
  const pagina = await agent.get('/login');
  assert.strictEqual(pagina.status, 200);
  assert.ok(pagina.text.includes('Nume de utilizator'));
  assert.ok(!/type="email"/.test(pagina.text));

  const bad = await agent.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'gresit' });
  assert.strictEqual(bad.status, 401);

  const ok = await agent.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  assert.strictEqual(ok.status, 302);
  assert.ok(ok.headers.location.endsWith('/schimba-parola')); // parolă temporară la prima intrare

  const rand = db.prepare('SELECT * FROM utilizatori').get();
  assert.strictEqual(rand.nume_utilizator, 'invatatoare');
});

test('migrare v1 → v2 → v3: email → nume_utilizator, plăți capătă categorie', async () => {
  const db = new Database(':memory:');
  db.exec(
    `CREATE TABLE utilizatori(
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       email TEXT NOT NULL UNIQUE COLLATE NOCASE,
       parola_hash TEXT NOT NULL, nume TEXT NOT NULL, rol TEXT NOT NULL DEFAULT 'parinte',
       copil_id INTEGER, colector INTEGER NOT NULL DEFAULT 0, stare TEXT NOT NULL DEFAULT 'activ',
       parola_temporara INTEGER NOT NULL DEFAULT 0, creat_la TEXT NOT NULL);
     CREATE TABLE plati(
       id INTEGER PRIMARY KEY AUTOINCREMENT, factura_id INTEGER NOT NULL, suma REAL NOT NULL,
       metoda TEXT NOT NULL, motiv TEXT, marcat_de INTEGER, marcata_la TEXT NOT NULL);`
  );
  db.prepare(
    `INSERT INTO utilizatori(email, parola_hash, nume, creat_la) VALUES('popescu@exemplu.ro','x','Popescu',?)`
  ).run(new Date().toISOString());
  db.prepare(
    `INSERT INTO plati(factura_id, suma, metoda, marcata_la) VALUES(1, 50, 'cash', ?)`
  ).run(new Date().toISOString());

  migreaza(db);
  const rand = db.prepare('SELECT * FROM utilizatori').get();
  assert.strictEqual(rand.nume_utilizator, 'popescu');
  assert.strictEqual(db.pragma('user_version')[0].user_version, 3);
  const plata = db.prepare('SELECT * FROM plati').get();
  assert.strictEqual(plata.categorie, 'invatatoare'); // plățile vechi rămân pe afterschool

  migreaza(db); // idempotent
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM utilizatori').get().n, 1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM plati').get().n, 1);
});

test('fără sesiune, /azi redirect la login; părintele primește 403', async () => {
  const { app } = await construieste({ copii: ['Ana'], parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1 }] });
  const anon = await request(app).get('/azi');
  assert.strictEqual(anon.status, 302);

  const p = request.agent(app);
  await p.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const r = await p.get('/azi');
  assert.strictEqual(r.status, 403);
});

test('prezență: toggle absent și comandă, calcul corect', async () => {
  const { db, app } = await construieste({ copii: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);

  // fără csrf → 403
  const faraCsrf = await agent.post('/api/azi').send({ data: '2026-12-02', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(faraCsrf.status, 403);

  const abs = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-02', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(abs.status, 200);
  assert.strictEqual(abs.body.prezent, 0);

  const masa = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  assert.strictEqual(masa.status, 200);
  assert.strictEqual(masa.body.contor.portii, 1);

  const luna = db.prepare("SELECT * FROM prezenta WHERE data LIKE '2026-12-%'").all();
  assert.ok(luna.length >= 2);
});

test('închidere lună: total corect, idempotentă, blocare editare', async () => {
  const { db, app } = await construieste({ copii: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);

  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-02', copilId: 1, camp: 'prezent', valoare: 0 });
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });

  const inchide = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  assert.strictEqual(inchide.status, 200);
  assert.strictEqual(inchide.body.totaluri.total, 80); // (3-1)*30 + 1*20

  const dinou = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  assert.strictEqual(dinou.body.deja, true);

  // facturile închise se citesc corect în UI (mapare snake_case → camelCase)
  const pagina = await agent.get('/facturi?luna=2026-12');
  assert.strictEqual(pagina.status, 200);
  assert.ok(!/undefined|NaN/.test(pagina.text));
  assert.ok(pagina.text.includes('80,00'));
  const print = await agent.get('/facturi/print?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(print.text));

  // editarea după închidere e refuzată și nu schimbă factura
  const edit = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(edit.status, 409);
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(f.total, 80);
});

test('plăți: cash parțial, depășire respinsă, părinte nu poate marca cash', async () => {
  const { db, app } = await construieste({
    copii: ['Ana'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1 }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  const factura = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(factura.total, 90); // 3 zile × 30

  const p1 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: 50, metoda: 'cash' });
  assert.strictEqual(p1.status, 200);
  assert.strictEqual(p1.body.rest, 40);

  const prea = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: 45, metoda: 'cash' });
  assert.strictEqual(prea.status, 400);

  const p2 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: 40, metoda: 'cash' });
  assert.strictEqual(p2.body.rest, 0);

  const negativ = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: -10, metoda: 'cash' });
  assert.strictEqual(negativ.status, 400); // corecție fără motiv

  const negativOk = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: -10, metoda: 'cash', motiv: 'greșeală' });
  assert.strictEqual(negativOk.status, 200);
  assert.strictEqual(negativOk.body.rest, 10);

  // părintele nu are voie la cash
  const parinte = request.agent(app);
  await parinte.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pagina = await parinte.get('/parinte');
  const m = pagina.text.match(/data-csrf="([^"]+)"/);
  const csrfP = m ? m[1] : '';
  const cashParinte = await parinte.post('/api/plata').set('x-csrf-token', csrfP).send({ facturaId: factura.id, suma: 5, metoda: 'cash' });
  assert.strictEqual(cashParinte.status, 403);
});

test('redeschiderea lunii e refuzată când există plăți', async () => {
  const { db, app } = await construieste({ copii: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 10, metoda: 'cash' });
  const r = await agent.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  assert.strictEqual(r.status, 409);
});

test('părintele vede doar copilul lui; colectorul vede clasa', async () => {
  const { app } = await construieste({
    copii: ['Ana Popescu', 'Bogdan Ionescu'],
    parinti: [
      { utilizator: 'popescu', parola: 'parola12345', copilId: 1 },
      { utilizator: 'ionescu', parola: 'parola12345', copilId: 2, colector: true },
    ],
  });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pa = await a.get('/parinte');
  assert.strictEqual(pa.status, 200);
  assert.ok(pa.text.includes('Ana Popescu'));
  assert.ok(!pa.text.includes('Ionescu'));
  assert.strictEqual((await a.get('/clasa')).status, 403);

  const b = request.agent(app);
  await b.post('/login').type('form').send({ utilizator: 'ionescu', parola: 'parola12345' });
  const pb = await b.get('/clasa');
  assert.strictEqual(pb.status, 200);
  assert.ok(pb.text.includes('Ana Popescu') && pb.text.includes('Bogdan Ionescu'));
});

test('înregistrare părinte: cod greșit, cod bun → în așteptare → aprobare → login', async () => {
  const { db, app } = await construieste({ copii: ['Ana Popescu'] });

  const gresit = await request(app).post('/inregistrare').type('form').send({
    codClasa: 'NU', utilizator: 'popescu', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.strictEqual(gresit.status, 400);

  const codGresit = await request(app).post('/inregistrare').type('form').send({
    codClasa: 'CLASA-XYZ', utilizator: 'popescu', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.ok(codGresit.text.includes('Codul clasei'));

  const userGresit = await request(app).post('/inregistrare').type('form').send({
    codClasa: CONFIG.codClasa, utilizator: 'a', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.ok(userGresit.text.includes('Numele de utilizator'));

  const bun = await request(app).post('/inregistrare').type('form').send({
    codClasa: CONFIG.codClasa, utilizator: 'popescu', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.strictEqual(bun.status, 200);
  assert.ok(bun.text.includes('Cererea a fost trimisă'));

  const blocat = await request(app).post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  assert.strictEqual(blocat.status, 403);

  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  const id = db.prepare("SELECT id FROM utilizatori WHERE nume_utilizator = 'popescu'").get().id;
  const ap = await agent.post('/api/utilizator/aprobare').set('x-csrf-token', csrf).send({ id, decizie: 'aproba' });
  assert.strictEqual(ap.status, 200);

  const ok = await request(app).post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  assert.strictEqual(ok.status, 302);
});

test('învățătoarea creează cont direct, cu parolă temporară (fără email)', async () => {
  const { app } = await construieste({ copii: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);

  const lipsa = await agent.post('/api/utilizator/creaza').set('x-csrf-token', csrf).send({ copilId: 1, utilizator: 'x' });
  assert.strictEqual(lipsa.status, 400);

  const creat = await agent.post('/api/utilizator/creaza').set('x-csrf-token', csrf).send({ copilId: 1, utilizator: 'popescu' });
  assert.strictEqual(creat.status, 200);
  assert.strictEqual(creat.body.utilizator, 'popescu');
  assert.strictEqual(creat.body.parola.length, 8);
  assert.ok(!Object.prototype.hasOwnProperty.call(creat.body, 'email'));

  const dublu = await agent.post('/api/utilizator/creaza').set('x-csrf-token', csrf).send({ copilId: 1, utilizator: 'popescu' });
  assert.strictEqual(dublu.status, 409);

  // contul creat se poate autentifica direct și e forțat să schimbe parola
  const intrare = await request(app)
    .post('/login')
    .type('form')
    .send({ utilizator: 'popescu', parola: creat.body.parola });
  assert.strictEqual(intrare.status, 302);
  assert.ok(intrare.headers.location.endsWith('/schimba-parola'));

  // ecranul Copii & conturi se randează curat
  const pagina = await agent.get('/copii');
  assert.ok(!/undefined|NaN/.test(pagina.text));
  assert.ok(pagina.text.includes('popescu'));
});

test('al treilea părinte al aceluiași copil e refuzat', async () => {
  const { app } = await construieste({
    copii: ['Ana Popescu'],
    parinti: [
      { utilizator: 'popescu', parola: 'parola12345', copilId: 1 },
      { utilizator: 'popescu.m', parola: 'parola12345', copilId: 1 },
    ],
  });
  const r = await request(app).post('/inregistrare').type('form').send({
    codClasa: CONFIG.codClasa, utilizator: 'popescu.t', nume: 'Tata', copil_id: 1, parola: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('maxim 2'));
});

test('nume de utilizator duplicat la înregistrare e refuzat', async () => {
  const { app } = await construieste({
    copii: ['Ana Popescu', 'Bogdan Ionescu'],
    parinti: [{ utilizator: 'ionescu', parola: 'parola12345', copilId: 2 }],
  });
  const r = await request(app).post('/inregistrare').type('form').send({
    codClasa: CONFIG.codClasa, utilizator: 'ionescu', nume: 'Mama', copil_id: 1, parola: 'parola12345',
  });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('luat'));
});

test('„Toți absenți" din bara de jos (formular, valoare text "0") chiar îi face absenți', async () => {
  const { db, app } = await construieste({ copii: ['Ana Popescu', 'Bogdan Ionescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  const data = '2026-12-03';

  // un copil notat prezent explicit, ca să se vadă diferența
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data, copilId: 1, camp: 'prezent', valoare: 1 });

  const r = await agent
    .post('/azi/bulk')
    .type('form')
    .send({ _csrf: csrf, data, prezent: '0' });
  assert.strictEqual(r.status, 302);

  const randuri = db.prepare('SELECT * FROM prezenta WHERE data = ?').all(data);
  assert.strictEqual(randuri.length, 2);
  assert.ok(randuri.every((x) => x.prezent === 0), 'toți trebuie să fie absenți');

  const pagina = await agent.get('/azi?data=' + data);
  assert.ok(pagina.text.includes('0 prezenți') || /<span id="c-prezenti">0<\/span>/.test(pagina.text));

  // și invers: "Toți prezenți"
  await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, data, prezent: '1' });
  const dupa = db.prepare('SELECT * FROM prezenta WHERE data = ?').all(data);
  assert.ok(dupa.every((x) => x.prezent === 1), 'toți trebuie să fie prezenți');
});

test('totalul e separat: cash pe afterschool nu acoperă masa și invers', async () => {
  const { db, app } = await construieste({ copii: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);

  // 3 zile prezente (1,2,3 decembrie) și masă în ultima zi → 90 afterschool + 20 masă
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(f.total_afterschool, 90);
  assert.strictEqual(f.total_mancare, 20);
  assert.strictEqual(f.total, 110);

  // plata pe afterschool nu are voie să treacă peste 90, deși totalul e 110
  const prea = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 110, metoda: 'cash' });
  assert.strictEqual(prea.status, 400);
  assert.ok(prea.body.eroare.includes('afterschool'));

  const cashAfterschool = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 90, metoda: 'cash', categorie: 'invatatoare' });
  assert.strictEqual(cashAfterschool.status, 200);
  assert.strictEqual(cashAfterschool.body.restInvatatoare, 0);
  assert.strictEqual(cashAfterschool.body.restMasa, 20);
  assert.strictEqual(cashAfterschool.body.rest, 20);

  // masa rămâne neplătită și nu are voie peste 20
  const preaMasa = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 25, metoda: 'cash', categorie: 'masa' });
  assert.strictEqual(preaMasa.status, 400);
  assert.ok(preaMasa.body.eroare.includes('masa'));

  // învățătoarea poate încasa și masa în bani gheață (părintele a dat cash tot)
  const cashMasa = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 20, metoda: 'cash', categorie: 'masa' });
  assert.strictEqual(cashMasa.status, 200);
  assert.strictEqual(cashMasa.body.restMasa, 0);
  assert.strictEqual(cashMasa.body.rest, 0);
});

test('colectorul marchează transfer doar pe masa și ecranul arată ambele buzunare', async () => {
  const { db, app } = await construieste({
    copii: ['Ana Popescu'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1, colector: true }],
  });
  const inv = request.agent(app);
  const { csrf } = await loginInvatatoare(inv);
  await inv.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  await inv.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();

  const col = request.agent(app);
  await col.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pagina = await col.get('/clasa');
  assert.strictEqual(pagina.status, 200);
  assert.ok(!/undefined|NaN/.test(pagina.text));
  assert.ok(pagina.text.includes('Masă · catering'));
  const m = pagina.text.match(/data-csrf="([^"]+)"/);

  const t = await col
    .post('/api/plata')
    .set('x-csrf-token', m[1])
    .send({ facturaId: f.id, suma: 20, metoda: 'transfer', categorie: 'masa' });
  assert.strictEqual(t.status, 200);
  assert.strictEqual(t.body.restMasa, 0);
  assert.strictEqual(t.body.restInvatatoare, 90);

  // colectorul nu poate marca cash
  const cash = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ facturaId: f.id, suma: 10, metoda: 'cash', categorie: 'masa' });
  assert.strictEqual(cash.status, 403);

  // părintele (necolector) vede ambele sume separate, doar ale copilului lui
  db.prepare("UPDATE utilizatori SET colector = 0 WHERE nume_utilizator = 'popescu'").run();
  const faraColector = request.agent(app);
  await faraColector.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pp = await faraColector.get('/parinte?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(pp.text));
  assert.ok(pp.text.includes('Afterschool — învățătoarei'));
  assert.ok(pp.text.includes('Masă — catering'));
  assert.ok(pp.text.includes('de dat: 90,00 lei'));   // afterschool încă neplătit
  assert.ok(pp.text.includes('achitat'));             // masa a fost achitată prin transfer
  assert.strictEqual((await faraColector.get('/clasa')).status, 403);
});

test('zi liberă: nu se taxează', async () => {
  const { db, app } = await construieste({ copii: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  // marchează 2 și 3 decembrie ca libere
  for (const d of ['2026-12-02', '2026-12-03']) {
    await agent.post('/api/zi').set('x-csrf-token', csrf).send({ data: d, scoala: 0 });
  }
  const stare = await agent.get('/facturi?luna=2026-12');
  assert.ok(!stare.text.includes('120,00')); // nu se taxează toate cele 3 zile
  const f = db.prepare('SELECT COUNT(*) AS n FROM facturi').get();
  assert.strictEqual(f.n, 0);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  const factura = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(factura.zile_prezente, 1); // doar 1 decembrie
  assert.strictEqual(factura.total, 30);
});
