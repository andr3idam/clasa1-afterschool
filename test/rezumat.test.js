'use strict';

// Rezumatul pentru grupul de WhatsApp: doar text, doar resturile, doar cine are voie să-l vadă.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const { textRezumat } = require('../src/rezumat');
const d = require('../src/data');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
CONFIG.tarifAfterschoolZi = 30;
CONFIG.pretMasaZi = 20;
CONFIG.pretEnglezaLectie = 20;
CONFIG.ziEngleza = 3; // miercuri
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi 3 dec; 2 dec = miercuri

const rand = (peste) => ({
  nume: 'Popescu Ana',
  zilePrezente: 2,
  portii: 1,
  lectiiEngleza: 1,
  restInvatatoare: 80,
  platitInvatatoare: 0,
  restMasa: 20,
  platitMasa: 0,
  ...peste,
});

test('textul are titlu, secțiunea învățătoarei cu detaliu și total', () => {
  const t = textRezumat({
    randuri: [rand()],
    titlu: 'After School 1C Albinuțe',
    numeLuna: 'decembrie 2026',
    inchisa: true,
  });
  assert.match(t, /^\*After School 1C Albinuțe — decembrie 2026\*$/m);
  assert.match(t, /\*De dat învățătoarei \(cash\)\*/);
  assert.match(t, /• Popescu Ana — 80,00 lei \(2 zile \+ 1 lecție\)/);
  assert.match(t, /Total: 80,00 lei/);
  assert.match(t, /\*Masă \(transfer la părintele colector\)\*/);
  assert.match(t, /• Popescu Ana — 20,00 lei \(1 porție\)/);
  assert.ok(!/provizorii/.test(t), 'luna închisă nu se anunță provizorie');
});

test('luna deschisă spune că sumele sunt provizorii', () => {
  const t = textRezumat({ randuri: [rand()], titlu: 'X', numeLuna: 'decembrie 2026', inchisa: false });
  assert.match(t, /_sume provizorii, până la închiderea lunii_/);
});

test('se trimit resturile: cine a dat o parte apare cu rest și cu „a dat deja"', () => {
  const t = textRezumat({
    randuri: [rand({ restInvatatoare: 50, platitInvatatoare: 30, restMasa: 0, platitMasa: 20 })],
    titlu: 'X',
    numeLuna: 'decembrie 2026',
    inchisa: false,
  });
  assert.match(t, /• Popescu Ana — 50,00 lei \(2 zile \+ 1 lecție, a dat deja 30,00 lei\)/);
  assert.match(t, /Total: 50,00 lei/);
  assert.ok(!/Masă \(transfer/.test(t), 'secțiunea de masă dispare când e achitată');
  assert.ok(!/20,00 lei \(1 porție\)/.test(t));
});

test('toată clasa achitată: un singur rând, fără liste goale', () => {
  const t = textRezumat({
    randuri: [rand({ restInvatatoare: 0, restMasa: 0 })],
    titlu: 'X',
    numeLuna: 'decembrie 2026',
    inchisa: true,
  });
  assert.match(t, /Toți au achitat luna asta\. ✓/);
  assert.ok(!/Total:/.test(t));
});

test('fără copii: spune clar că nu e nimic de plată', () => {
  const t = textRezumat({ randuri: [], titlu: 'X', numeLuna: 'decembrie 2026', inchisa: false });
  assert.match(t, /Nicio sumă de plată luna asta\./);
});

test('numele cu * sau _ nu strică formatarea WhatsApp', () => {
  const t = textRezumat({
    randuri: [rand({ nume: '*Ionescu_ Radu' })],
    titlu: 'X', numeLuna: 'decembrie 2026', inchisa: true,
  });
  assert.match(t, /• Ionescu Radu — 80,00 lei/);
});

// ---- ruta: /api/rezumat ----

async function lume() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  d.scrieZi(db, 1, '2026-12-02', { prezent: 1, comanda: 1 });
  d.scrieZi(db, 1, '2026-12-03', { prezent: 1, comanda: 0 });
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  return { db, a };
}

test('învățătoarea primește textul lunii, cu sumele reale din prezență', async () => {
  const { a } = await lume();
  const r = await a.get('/api/rezumat?luna=2026-12');
  assert.strictEqual(r.status, 200);
  assert.match(r.body.text, /• Popescu Ana — 80,00 lei \(2 zile \+ 1 lecție\)/);
  assert.match(r.body.text, /• Popescu Ana — 20,00 lei \(1 porție\)/);
});

test('un părinte obișnuit nu vede sumele clasei (403)', async () => {
  const { db } = await lume();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const bcrypt = require('bcryptjs');
  db.prepare(
    "INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la) VALUES('popescu',?, 'Parinte', 'parinte', 1, 'activ', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const r = await a.get('/api/rezumat?luna=2026-12');
  assert.strictEqual(r.status, 403);
});

test('fără sesiune: 401, nu text', async () => {
  const { db } = await lume();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const r = await request(app).get('/api/rezumat?luna=2026-12');
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.body.text, undefined);
});

test('butonul e pe Plăți (învățătoarea) și pe raportul clasei (colectorul)', async () => {
  const { a, db } = await lume();
  assert.match((await a.get('/plati')).text, /data-rezumat data-luna="2026-12"/);

  const bcrypt = require('bcryptjs');
  db.prepare(
    "INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, colector, stare, creat_la) VALUES('ionescu',?, 'Colector', 'parinte', 1, 1, 'activ', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const c = request.agent(app);
  await c.post('/login').type('form').send({ utilizator: 'ionescu', parola: 'parola12345' });
  assert.match((await c.get('/clasa')).text, /data-rezumat data-luna="2026-12"/);
});
