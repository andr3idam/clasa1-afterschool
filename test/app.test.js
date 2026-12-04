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
CONFIG.pretEnglezaLectie = 0; // testele de aici verifică plăți/buzunare; engleza are test/engleza.test.js
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi, 3 decembrie 2026

async function construieste({ copii = [], parinti = [], temporara = false } = {}) {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  // învățătoarea și-a schimbat deja parola temporară (fluxul primei intrări e testat separat)
  if (!temporara) db.prepare("UPDATE utilizatori SET parola_temporara = 0 WHERE rol = 'invatatoare'").run();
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
  const { db, app } = await construieste({ temporara: true });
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

test('migrare v1 → v5: email → nume_utilizator, categorii la plăți, sursă la zile, provizoriu la facturi', async () => {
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
  assert.strictEqual(db.pragma('user_version')[0].user_version, 8);
  assert.ok(db.pragma('table_info(utilizatori)').some((c) => c.name === 'sesiune_ver'));
  const plata = db.prepare('SELECT * FROM plati').get();
  assert.strictEqual(plata.categorie, 'invatatoare'); // plățile vechi rămân pe afterschool
  assert.ok(db.pragma('table_info(plati)').some((c) => c.name === 'marcat_de_nume'));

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

  const inchide = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  assert.strictEqual(inchide.status, 200);
  // 1 decembrie e zi liberă (Ziua Națională) → rămân 2 și 3 decembrie: o absență + o masă
  assert.strictEqual(inchide.body.totaluri.total, 50);

  const dinou = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  assert.strictEqual(dinou.body.deja, true);

  // facturile închise se citesc corect în UI (mapare snake_case → camelCase)
  const pagina = await agent.get('/facturi?luna=2026-12');
  assert.strictEqual(pagina.status, 200);
  assert.ok(!/undefined|NaN/.test(pagina.text));
  // la învățătoare nu apare totalul general (doar la părinte): învățătoare 30 + masă 20
  assert.ok(pagina.text.includes('30,00') && pagina.text.includes('20,00'));
  const print = await agent.get('/facturi/print?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(print.text));

  // editarea după închidere e refuzată și nu schimbă factura
  const edit = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(edit.status, 409);
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(f.total, 50);
});

test('plăți: cash parțial, depășire respinsă, părinte nu poate marca cash', async () => {
  const { db, app } = await construieste({
    copii: ['Ana'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1 }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const factura = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(factura.total, 60); // 2 zile de curs (1 decembrie e liberă) × 30

  const p1 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: 50, metoda: 'cash' });
  assert.strictEqual(p1.status, 200);
  assert.strictEqual(p1.body.rest, 10);

  const prea = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: 15, metoda: 'cash' });
  assert.strictEqual(prea.status, 400);

  const p2 = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: factura.id, suma: 10, metoda: 'cash' });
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

test('redeschiderea lunii e permisă și cu plăți; plata rămâne', async () => {
  const { db, app } = await construieste({ copii: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 10, metoda: 'cash' });
  const r = await agent.post('/api/redeschide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM plati WHERE factura_id = ?').get(f.id).n, 1);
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
  const data = '2026-12-02';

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

  // 1 decembrie e liberă (Ziua Națională) → 2 zile de curs (2 și 3) și o masă
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(f.total_afterschool, 60);
  assert.strictEqual(f.total_mancare, 20);
  assert.strictEqual(f.total, 80);

  // plata pe afterschool nu are voie să treacă peste 60, deși totalul e 80
  const prea = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 80, metoda: 'cash' });
  assert.strictEqual(prea.status, 400);
  assert.ok(prea.body.eroare.includes('afterschool'));

  const cashAfterschool = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 60, metoda: 'cash', categorie: 'invatatoare' });
  assert.strictEqual(cashAfterschool.status, 200);
  assert.strictEqual(cashAfterschool.body.restInvatatoare, 0);
  assert.strictEqual(cashAfterschool.body.restMasa, 20);
  assert.strictEqual(cashAfterschool.body.rest, 20);

  // masa nu se încasează cash de către învățătoare — se plătește prin transfer la colector
  const cashMasa = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 25, metoda: 'cash', categorie: 'masa' });
  assert.strictEqual(cashMasa.status, 403);
  assert.ok(cashMasa.body.eroare.includes('colector'));
});

test('colectorul marchează transfer doar pe masa și ecranul arată ambele buzunare', async () => {
  const { db, app } = await construieste({
    copii: ['Ana Popescu'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1, colector: true }],
  });
  const inv = request.agent(app);
  const { csrf } = await loginInvatatoare(inv);
  await inv.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  await inv.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();

  const col = request.agent(app);
  await col.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pagina = await col.get('/clasa');
  assert.strictEqual(pagina.status, 200);
  assert.ok(!/undefined|NaN/.test(pagina.text));
  assert.ok(pagina.text.includes('Masă · catering'));
  // un singur buton de transfer (pe masă); afterschool-ul e doar informativ
  assert.strictEqual((pagina.text.match(/data-plata="transfer"[^>]*>Achitat</g) || []).length, 1);
  assert.ok(!pagina.text.includes('data-categorie="invatatoare" data-rest'));
  const m = pagina.text.match(/data-csrf="([^"]+)"/);

  const t = await col
    .post('/api/plata')
    .set('x-csrf-token', m[1])
    .send({ facturaId: f.id, suma: 20, metoda: 'transfer', categorie: 'masa' });
  assert.strictEqual(t.status, 200);
  assert.strictEqual(t.body.restMasa, 0);
  assert.strictEqual(t.body.restInvatatoare, 60);

  // colectorul nu poate marca cash
  const cash = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ facturaId: f.id, suma: 10, metoda: 'cash', categorie: 'masa' });
  assert.strictEqual(cash.status, 403);

  // ...și nici transfer pe afterschool (acela se dă cash învățătoarei)
  const transferAfterschool = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ facturaId: f.id, suma: 10, metoda: 'transfer', categorie: 'invatatoare' });
  assert.strictEqual(transferAfterschool.status, 403);

  // ecranul colectorului nu oferă buton pentru afterschool
  const paginaDupa = await col.get('/clasa');
  assert.ok(!paginaDupa.text.includes('data-categorie="invatatoare" data-rest'));

  // părintele (necolector) vede ambele sume separate, doar ale copilului lui
  db.prepare("UPDATE utilizatori SET colector = 0 WHERE nume_utilizator = 'popescu'").run();
  const faraColector = request.agent(app);
  await faraColector.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pp = await faraColector.get('/parinte?luna=2026-12');
  assert.ok(!/undefined|NaN/.test(pp.text));
  assert.ok(pp.text.includes('Afterschool — învățătoarei'));
  assert.ok(pp.text.includes('Masă — catering'));
  assert.ok(pp.text.includes('de dat: 60,00 lei'));   // afterschool încă neplătit
  assert.ok(pp.text.includes('achitat'));             // masa a fost achitată prin transfer
  assert.strictEqual((await faraColector.get('/clasa')).status, 403);
});

test('ecranul de plăți al învățătoarei: cash doar pe afterschool, masa e prin transfer', async () => {
  const { db, app } = await construieste({ copii: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });

  const pagina = await agent.get('/plati?luna=2026-12');
  assert.strictEqual(pagina.status, 200);
  assert.ok(!/undefined|NaN/.test(pagina.text));
  // un singur buton de încasare (afterschool), niciunul pe masă
  assert.strictEqual((pagina.text.match(/data-plata=/g) || []).length, 1);
  assert.ok(!pagina.text.includes('Cash masă'));
  assert.ok(/class="pr pr-masa"[\s\S]*?la colector/.test(pagina.text), 'masa trimisă la colector');
  // dialogul propriu e disponibil, nu prompt() nativ
  assert.ok(!/prompt\(/.test(pagina.text));
  assert.ok(pagina.text.includes('app.js'));

  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  const cashMasa = await agent.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 20, metoda: 'cash', categorie: 'masa' });
  assert.strictEqual(cashMasa.status, 403);
});

test('toate ecranele învățătoarei se randează curat (fără undefined/NaN)', async () => {
  const { app } = await construieste({
    copii: ['Ana Popescu', 'Bogdan Ionescu'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1, colector: true }],
  });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });

  const ecrane = [
    '/azi',
    '/azi?data=2026-12-24',   // zi de vacanță
    '/azi?data=2026-12-05',   // sâmbătă
    '/luna',
    '/luna?luna=2027-02',     // vacanța de schi
    '/facturi',
    '/facturi?luna=2026-11',
    '/facturi/print?luna=2026-12',
    '/plati',
    '/copii',
    '/setari',
    '/schimba-parola',
  ];
  for (const cale of ecrane) {
    const r = await agent.get(cale);
    assert.strictEqual(r.status, 200, `${cale} → ${r.status}`);
    assert.ok(!/undefined|NaN/.test(r.text), `${cale} conține undefined/NaN`);
  }

  // părintele și colectorul
  const p = request.agent(app);
  await p.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  for (const cale of ['/parinte', '/parinte?luna=2026-11', '/clasa', '/clasa/print?luna=2026-12']) {
    const r = await p.get(cale);
    assert.strictEqual(r.status, 200, `${cale} → ${r.status}`);
    assert.ok(!/undefined|NaN/.test(r.text), `${cale} conține undefined/NaN`);
  }
});

test('ziua liberă marcată manual, apoi ziua de program: comutarea merge', async () => {
  const { db, app } = await construieste({ copii: ['Ana'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);
  // 1 decembrie e oricum liberă (calendarul școlar); marchez și 3 decembrie liberă
  await agent.post('/api/zi').set('x-csrf-token', csrf).send({ data: '2026-12-03', scoala: 0 });
  const stare = await agent.get('/facturi?luna=2026-12');
  assert.ok(stare.text.includes('30,00')); // doar 2 decembrie rămâne taxabilă
  const f0 = db.prepare('SELECT COUNT(*) AS n FROM facturi').get();
  assert.strictEqual(f0.n, 0);
  await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const factura = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(factura.zile_prezente, 1);
  assert.strictEqual(factura.total, 30);
});

test('ziua liberă din calendarul școlar: blocată, netaxată, deblocabilă', async () => {
  const { db, app } = await construieste({ copii: ['Ana Popescu'] });
  const agent = request.agent(app);
  const { csrf } = await loginInvatatoare(agent);

  // 1 decembrie = Ziua Națională, 24 decembrie = vacanța de iarnă
  const pagina = await agent.get('/azi?data=2026-12-24');
  assert.strictEqual(pagina.status, 200);
  assert.ok(pagina.text.includes('Vacanța de iarnă'));
  assert.ok(pagina.text.includes('Am ținut program azi'));

  const blocat = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-24', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(blocat.status, 409);
  assert.ok(blocat.body.eroare.includes('calendarul școlar'));

  const bulkBlocat = await agent.post('/azi/bulk').type('form').send({ _csrf: csrf, data: '2026-12-24', prezent: '0' });
  assert.strictEqual(bulkBlocat.status, 409);

  // învățătoarea poate debloca ziua dacă a ținut program
  await agent.post('/api/zi').set('x-csrf-token', csrf).send({ data: '2026-12-24', scoala: 1 });
  const deblocat = await agent.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-24', copilId: 1, camp: 'comanda', valoare: 1 });
  assert.strictEqual(deblocat.status, 200);
  assert.strictEqual(deblocat.body.comanda, 1);

  // 24 decembrie e deblocată și are masă; 1 decembrie rămâne liberă → se calculează doar
  // zilele de până azi din luna curentă (2 și 3 decembrie) = 60 lei, fără porții
  const inchis = await agent.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  assert.strictEqual(inchis.body.totaluri.total, 60);
  const zi24 = db.prepare("SELECT * FROM zile WHERE data = '2026-12-24'").get();
  assert.strictEqual(zi24.scoala, 1);
  assert.strictEqual(zi24.sursa, 'manual');
});

test('importul calendarului nu calcă peste zilele notate de învățătoare', async () => {
  const { db } = await construieste({ copii: ['Ana Popescu'] });
  const d = require('../src/data');
  const h = require('../src/helpers');

  // învățătoarea a notat explicit 24 decembrie ca zi cu program
  await d.seteazaZi(db, '2026-12-24', { scoala: 1 }, 1);
  const raport = d.aplicaCalendar(db, new Date('2026-12-03T12:00:00Z'));

  assert.ok(raport.adaugate.length > 20, 'adaugă zilele libere lipsă');
  assert.ok(raport.sarite.some((s) => s.data === '2026-12-24'));
  const zi = db.prepare("SELECT * FROM zile WHERE data = '2026-12-24'").get();
  assert.strictEqual(zi.scoala, 1);
  assert.strictEqual(zi.sursa, 'manual');

  // idempotent: a doua rulare nu mai adaugă nimic
  const dinou = d.aplicaCalendar(db, new Date('2026-12-03T12:00:00Z'));
  assert.strictEqual(dinou.adaugate.length, 0);
  assert.strictEqual(dinou.actualizate.length, raport.adaugate.length);

  // o zi din vacanță nu se taxează nici fără nicio notare
  assert.strictEqual(d.scoalaImplicita(db, '2026-12-28'), 0);
  assert.strictEqual(d.scoalaImplicita(db, '2026-12-02'), 1); // miercuri, zi de curs
  assert.strictEqual(d.scoalaImplicita(db, '2026-12-05'), 0); // sâmbătă
  assert.ok(h.ziSaptamana('2026-12-05') === 6);

  // o zi din vacanța de toamnă (lună trecută): liberă, apoi deblocată de învățătoare
  assert.strictEqual(d.scoalaImplicita(db, '2026-10-27'), 0);
  d.seteazaZi(db, '2026-10-27', { scoala: 1 }, 1);
  assert.strictEqual(d.scoalaImplicita(db, '2026-10-27'), 1);
});

test('niciun ecran nu folosește dialoguri native (confirm/prompt/alert)', async () => {
  const { app } = await construieste({
    copii: ['Ana Popescu'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1, colector: true }],
  });
  const inv = request.agent(app);
  await loginInvatatoare(inv);
  for (const cale of ['/azi', '/luna', '/copii', '/plati', '/facturi', '/setari', '/azi?data=2026-12-03']) {
    const r = await inv.get(cale);
    assert.strictEqual(r.status, 200, cale);
    assert.ok(!/\bconfirm\(|\bprompt\(|\balert\(/.test(r.text), cale + ' folosește un dialog nativ');
  }
  const par = request.agent(app);
  await par.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  for (const cale of ['/parinte', '/clasa']) {
    const r = await par.get(cale);
    assert.strictEqual(r.status, 200, cale);
    assert.ok(!/\bconfirm\(|\bprompt\(|\balert\(/.test(r.text), cale + ' folosește un dialog nativ');
  }
  // dialogurile aplicației se rezolvă din propriii handleri, nu din evenimentul `close`
  const js = await inv.get('/app.js');
  assert.strictEqual(js.status, 200);
  assert.ok(/function termina\(/.test(js.text));
  assert.ok(!/addEventListener\(\s*'close'/.test(js.text), 'nu te baza pe evenimentul close al <dialog>');
});

test('colectorul poate marca banii primiți pe masă și înainte de închiderea lunii', async () => {
  const { db, app } = await construieste({
    copii: ['Ana Popescu'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1, colector: true }],
  });
  const inv = request.agent(app);
  const { csrf } = await loginInvatatoare(inv);
  await inv.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-02', copilId: 1, camp: 'comanda', valoare: 1 });
  await inv.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });

  const col = request.agent(app);
  await col.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const pagina = await col.get('/clasa');
  assert.strictEqual(pagina.status, 200);
  assert.ok(pagina.text.includes('provizoriu'), 'luna deschisă se anunță ca provizorie');
  assert.ok(/data-plata="transfer"[^>]*>Achitat</.test(pagina.text), 'butonul de transfer („Achitat") există înainte de închidere');

  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.ok(f, 'factura provizorie se creează la deschiderea raportului');
  assert.strictEqual(f.provizoriu, 1);
  assert.strictEqual(f.total_afterschool, 60); // 2 zile × 30
  assert.strictEqual(f.total_mancare, 40); // 2 porții × 20

  const m = pagina.text.match(/data-csrf="([^"]+)"/);
  const t = await col.post('/api/plata').set('x-csrf-token', m[1]).send({ facturaId: f.id, suma: 15, metoda: 'transfer', categorie: 'masa' });
  assert.strictEqual(t.status, 200);
  assert.strictEqual(t.body.restMasa, 25);

  // închiderea lunii nu pierde plata și îngheață factura
  const inchis = await inv.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  assert.strictEqual(inchis.status, 200);
  const dupa = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();
  assert.strictEqual(dupa.provizoriu, 0);
  assert.strictEqual(dupa.id, f.id);
  const plata = await inv.get('/plati?luna=2026-12');
  assert.ok(plata.text.includes('15,00'), 'plata din timpul lunii rămâne pe factură');
  assert.ok(!/undefined|NaN/.test(plata.text));
});

test('corecție: se scoate o sumă introdusă greșit, doar pe buzunarul propriu și cu motiv', async () => {
  const { db, app } = await construieste({
    copii: ['Ana Popescu'],
    parinti: [{ utilizator: 'popescu', parola: 'parola12345', copilId: 1, colector: true }],
  });
  const inv = request.agent(app);
  const { csrf } = await loginInvatatoare(inv);
  await inv.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-12', confirmaZileRamase: 1 });
  const f = db.prepare("SELECT * FROM facturi WHERE luna = '2026-12'").get();

  // încasează 60, apoi observă că a greșit și scoate 20
  await inv.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 60, metoda: 'cash', categorie: 'invatatoare' });
  const faraMotiv = await inv.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: -20, metoda: 'cash', categorie: 'invatatoare' });
  assert.strictEqual(faraMotiv.status, 400);
  const preaMult = await inv.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: -90, metoda: 'cash', categorie: 'invatatoare', motiv: 'am greșit foarte mult' });
  assert.strictEqual(preaMult.status, 400);

  const corectie = await inv.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: -20, metoda: 'cash', categorie: 'invatatoare', motiv: 'am scris 60 în loc de 40' });
  assert.strictEqual(corectie.status, 200);
  assert.strictEqual(corectie.body.platitInvatatoare, 40);
  assert.strictEqual(corectie.body.restInvatatoare, 20);

  // butonul de corecție apare doar pe buzunarul propriu: învățătoare → afterschool
  const pagina = await inv.get('/plati?luna=2026-12');
  const corectii = pagina.text.match(/data-corectie="1" data-suma="([^"]+)" data-categorie="([^"]+)"/g) || [];
  assert.ok(corectii.length >= 1, 'apare butonul de corecție pe plățile de afterschool');
  assert.ok(corectii.every((c) => c.includes('data-categorie="invatatoare"')));

  // învățătoarea nu poate corecta masa (nici măcar o plată existentă acolo)
  const masa = await inv.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: -10, metoda: 'cash', categorie: 'masa', motiv: 'nu e treaba mea' });
  assert.strictEqual(masa.status, 403);
});
