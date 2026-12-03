'use strict';

// Reparații din revizia de securitate (2026-12-03):
// 1. parola temporară blochează orice ecran până la schimbare
// 2. schimbarea / resetarea parolei și dezactivarea scot sesiunile vechi
// 3. nu se creează facturi pentru luni viitoare sau dinaintea începutului clasei
// 4. un formular cu sesiune expirată nu primește JSON brut

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const auth = require('../src/auth');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
CONFIG.tarifAfterschoolZi = 30;
CONFIG.pretMasaZi = 20;
CONFIG.primaLuna = '2026-09';
const CLOCK = () => new Date('2026-12-03T12:00:00Z');

async function construieste({ temporara = false, parinti = [] } = {}) {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  if (!temporara) db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  for (const p of parinti) {
    db.prepare(
      `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, colector, stare, parola_temporara, creat_la)
       VALUES(?,?,?,?,?,?,?,?,?)`
    ).run(p.utilizator, await auth.hashParola(p.parola), p.utilizator, 'parinte', 1, p.colector ? 1 : 0, 'activ', p.temporara ? 1 : 0, 'x');
  }
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 'test-secret', clock: CLOCK });
  return { db, app };
}

async function intra(agent, utilizator = 'invatatoare', parola = 'parola12345') {
  return agent.post('/login').type('form').send({ utilizator, parola });
}

function cookieDin(res) {
  return (res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
}

async function csrfDin(agent, cale) {
  const p = await agent.get(cale);
  const m = p.text.match(/data-csrf="([^"]+)"/) || p.text.match(/name="_csrf" value="([^"]+)"/);
  return m ? m[1] : '';
}

// ---------- 1. parola temporară ----------

test('parolă temporară: orice ecran duce la /schimba-parola', async () => {
  const { app } = await construieste({ temporara: true });
  const a = request.agent(app);
  await intra(a);
  const r = await a.get('/azi');
  assert.strictEqual(r.status, 302);
  assert.ok(r.headers.location.endsWith('/schimba-parola'));
  assert.strictEqual((await a.get('/schimba-parola')).status, 200);
});

test('parolă temporară: API-ul refuză cu 403 până la schimbare', async () => {
  const { app } = await construieste({ temporara: true });
  const a = request.agent(app);
  await intra(a);
  const csrf = await csrfDin(a, '/schimba-parola');
  assert.ok(csrf, 'formularul de schimbare are csrf');
  const r = await a.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-02', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.body.eroare, 'schimba-parola');
});

test('parolă temporară: după schimbare, ecranele se deschid', async () => {
  const { app } = await construieste({ temporara: true });
  const a = request.agent(app);
  await intra(a);
  const csrf = await csrfDin(a, '/schimba-parola');
  const s = await a.post('/schimba-parola').type('form').send({ _csrf: csrf, parola: 'parolanoua1', parola2: 'parolanoua1' });
  assert.strictEqual(s.status, 302);
  assert.strictEqual((await a.get('/azi')).status, 200);
});

// ---------- 2. sesiuni revocate ----------

test('schimbarea parolei scoate sesiunile vechi, dar nu și pe cea curentă', async () => {
  const { app } = await construieste();
  const a = request.agent(app);
  const vechi = cookieDin(await intra(a));
  const csrf = await csrfDin(a, '/azi');
  await a.post('/schimba-parola').type('form').send({ _csrf: csrf, parola: 'parolanoua1', parola2: 'parolanoua1' });
  const r = await request(app).get('/azi').set('Cookie', vechi);
  assert.strictEqual(r.status, 302, 'cookie-ul vechi nu mai e valid');
  assert.ok(r.headers.location.endsWith('/login'));
  assert.strictEqual((await a.get('/azi')).status, 200, 'cel care a schimbat parola rămâne înăuntru');
});

test('resetarea parolei de către învățătoare scoate părintele de pe telefonul vechi', async () => {
  const { db, app } = await construieste({ parinti: [{ utilizator: 'popescu', parola: 'parola12345' }] });
  const p = request.agent(app);
  const vechi = cookieDin(await intra(p, 'popescu'));
  assert.strictEqual((await request(app).get('/parinte').set('Cookie', vechi)).status, 200);

  const inv = request.agent(app);
  await intra(inv);
  const csrf = await csrfDin(inv, '/azi');
  const id = db.prepare("SELECT id FROM utilizatori WHERE nume_utilizator = 'popescu'").get().id;
  const reset = await inv.post('/api/utilizator/reset-parola').set('x-csrf-token', csrf).send({ id });
  assert.strictEqual(reset.status, 200);

  const r = await request(app).get('/parinte').set('Cookie', vechi);
  assert.strictEqual(r.status, 302);
  assert.ok(r.headers.location.endsWith('/login'));
});

test('un cont dezactivat și apoi reactivat nu își recapătă sesiunile vechi', async () => {
  const { db, app } = await construieste({ parinti: [{ utilizator: 'popescu', parola: 'parola12345' }] });
  const vechi = cookieDin(await intra(request.agent(app), 'popescu'));
  const inv = request.agent(app);
  await intra(inv);
  const csrf = await csrfDin(inv, '/azi');
  const id = db.prepare("SELECT id FROM utilizatori WHERE nume_utilizator = 'popescu'").get().id;
  await inv.post('/api/utilizator/stare').set('x-csrf-token', csrf).send({ id, stare: 'dezactivat' });
  await inv.post('/api/utilizator/stare').set('x-csrf-token', csrf).send({ id, stare: 'activ' });
  const r = await request(app).get('/parinte').set('Cookie', vechi);
  assert.strictEqual(r.status, 302);
});

test('token-urile emise înainte de reparație (fără versiune) rămân valide până la prima schimbare', async () => {
  const { db, app } = await construieste();
  const id = db.prepare("SELECT id FROM utilizatori WHERE nume_utilizator = 'invatatoare'").get().id;
  const exp = Date.now() + 3600_000;
  const crypto = require('crypto');
  const base = `${id}.${exp}`;
  const sig = crypto.createHmac('sha256', 'test-secret').update(base).digest('base64url');
  const r = await request(app).get('/azi').set('Cookie', `c1sid=${base}.${sig}`);
  assert.strictEqual(r.status, 200);
});

// ---------- 3. luni în afara intervalului ----------

test('ecranul Plăți pe o lună viitoare nu creează facturi', async () => {
  const { db, app } = await construieste();
  const a = request.agent(app);
  await intra(a);
  const r = await a.get('/plati?luna=2031-05');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM facturi WHERE luna = '2031-05'").get().n, 0);
});

test('ecranul Plăți pe o lună dinaintea clasei nu creează facturi', async () => {
  const { db, app } = await construieste();
  const a = request.agent(app);
  await intra(a);
  await a.get('/plati?luna=2026-04');
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM facturi WHERE luna = '2026-04'").get().n, 0);
});

test('raportul colectorului pe o lună viitoare nu creează facturi', async () => {
  const { db, app } = await construieste({ parinti: [{ utilizator: 'colector', parola: 'parola12345', colector: true }] });
  const a = request.agent(app);
  await intra(a, 'colector');
  assert.strictEqual((await a.get('/clasa?luna=2027-03')).status, 200);
  assert.strictEqual((await a.get('/clasa/print?luna=2027-03')).status, 200);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM facturi WHERE luna = '2027-03'").get().n, 0);
});

test('luna curentă primește în continuare facturi provizorii', async () => {
  const { db, app } = await construieste();
  const a = request.agent(app);
  await intra(a);
  await a.get('/plati');
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM facturi WHERE luna = '2026-12' AND provizoriu = 1").get().n, 1);
});

test('închiderea lunii viitoare sau dinaintea clasei e refuzată', async () => {
  const { db, app } = await construieste();
  const a = request.agent(app);
  await intra(a);
  const csrf = await csrfDin(a, '/azi');
  const viitoare = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2027-01' });
  assert.strictEqual(viitoare.status, 400);
  const inainte = await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-04' });
  assert.strictEqual(inainte.status, 400);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM luni WHERE inchisa = 1').get().n, 0);
});

test('o plată pe o factură provizorie din viitor (rămasă din trecut) e refuzată', async () => {
  const { db, app } = await construieste();
  db.prepare(
    `INSERT INTO facturi(luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la, provizoriu)
     VALUES('2031-05', 1, 22, 0, 660, 0, 660, 'x', 1)`
  ).run();
  const fid = db.prepare("SELECT id FROM facturi WHERE luna = '2031-05'").get().id;
  const a = request.agent(app);
  await intra(a);
  const csrf = await csrfDin(a, '/azi');
  const r = await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: fid, suma: 30, metoda: 'cash', categorie: 'invatatoare' });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM plati').get().n, 0);
});

test('config: primaLuna invalidă oprește pornirea', () => {
  const fs = require('fs');
  const path = require('path');
  const f = path.join(require('os').tmpdir(), `c1-cfg-${process.pid}.json`);
  fs.writeFileSync(f, JSON.stringify({ codClasa: 'ABCD', primaLuna: '2026-13' }));
  try {
    assert.throws(() => incarcaConfig(f), /primaLuna/);
  } finally {
    fs.unlinkSync(f);
  }
});

// ---------- 4. CSRF pe formulare ----------

test('formular fără csrf, cu sesiune expirată: redirect la login, nu JSON', async () => {
  const { app } = await construieste();
  const r = await request(app).post('/azi/toggle').type('form').send({ data: '2026-12-02', copilId: '1', camp: 'prezent', valoare: '0' });
  assert.strictEqual(r.status, 302);
  assert.ok(r.headers.location.endsWith('/login'));
});

test('formular cu csrf vechi, sesiune validă: pagină HTML cu link înapoi', async () => {
  const { app } = await construieste();
  const a = request.agent(app);
  await intra(a);
  const r = await a.post('/azi/toggle').type('form').send({ _csrf: 'vechi', data: '2026-12-02', copilId: '1', camp: 'prezent', valoare: '0' });
  assert.strictEqual(r.status, 403);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.ok(/Reîncarcă/.test(r.text));
});

test('API fără csrf: rămâne JSON 403', async () => {
  const { app } = await construieste();
  const a = request.agent(app);
  await intra(a);
  const r = await a.post('/api/azi').send({ data: '2026-12-02', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.body.eroare, 'csrf');
});
