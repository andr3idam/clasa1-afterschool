'use strict';

// „Resetează luna": șterge tot ce ține de o lună (plăți, facturi, închidere, prezență, notițele zilelor),
// păstrează calendarul școlar, copiii și conturile; lasă o copie JSON a ce a șters.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const d = require('../src/data');

const CONFIG = incarcaConfig(null);
CONFIG.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
const CLOCK = () => new Date('2026-12-03T12:00:00Z');

async function construieste(dbFile = ':memory:') {
  const db = openDb(dbFile);
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  return { db, a, csrf };
}

/** Noiembrie cu de toate: absență, meniu, lună închisă, o plată. Plus o absență în decembrie. */
async function populeaza({ a, csrf, db }) {
  await a.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-11-03', copilId: 1, camp: 'prezent', valoare: 0 });
  await a.post('/api/zi').set('x-csrf-token', csrf).send({ data: '2026-11-04', scoala: 0 }); // zi notată manual
  await a.post('/api/azi').set('x-csrf-token', csrf).send({ data: '2026-12-02', copilId: 1, camp: 'prezent', valoare: 0 });
  await a.post('/api/inchide-luna').set('x-csrf-token', csrf).send({ luna: '2026-11' });
  const f = db.prepare("SELECT id FROM facturi WHERE luna = '2026-11'").get();
  const p = await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: f.id, suma: 30, metoda: 'cash' });
  assert.strictEqual(p.status, 200);
}

const numar = (db, sql, ...args) => db.prepare(sql).get(...args).n;

test('resetarea fără confirmarea corectă e refuzată și nu șterge nimic', async () => {
  const ctx = await construieste();
  await populeaza(ctx);
  const r = await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ luna: '2026-11', confirmare: 'da' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(numar(ctx.db, "SELECT COUNT(*) AS n FROM facturi WHERE luna = '2026-11'"), 1);
});

test('resetarea lunii șterge plățile, facturile, închiderea, prezența și notițele zilelor', async () => {
  const ctx = await construieste();
  await populeaza(ctx);
  const r = await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ luna: '2026-11', confirmare: '2026-11' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(
    { plati: r.body.sterse.plati, facturi: r.body.sterse.facturi, prezenta: r.body.sterse.prezenta, luni: r.body.sterse.luni },
    { plati: 1, facturi: 1, prezenta: 1, luni: 1 }
  );
  const { db } = ctx;
  assert.strictEqual(numar(db, 'SELECT COUNT(*) AS n FROM plati'), 0);
  assert.strictEqual(numar(db, "SELECT COUNT(*) AS n FROM facturi WHERE luna = '2026-11'"), 0);
  assert.strictEqual(numar(db, "SELECT COUNT(*) AS n FROM luni WHERE luna = '2026-11'"), 0);
  assert.strictEqual(numar(db, "SELECT COUNT(*) AS n FROM prezenta WHERE data LIKE '2026-11-%'"), 0);
  assert.strictEqual(numar(db, "SELECT COUNT(*) AS n FROM zile WHERE data = '2026-11-04'"), 0, 'ziua notată manual dispare');
});

test('resetarea păstrează calendarul școlar, alte luni, copiii și conturile', async () => {
  const ctx = await construieste();
  await populeaza(ctx);
  const { db } = ctx;
  const calendarInainte = numar(db, "SELECT COUNT(*) AS n FROM zile WHERE sursa = 'calendar' AND data LIKE '2026-11-%'");
  assert.ok(calendarInainte > 0, 'noiembrie are zile libere din calendar (Sf. Andrei)');
  await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ luna: '2026-11', confirmare: '2026-11' });
  assert.strictEqual(numar(db, "SELECT COUNT(*) AS n FROM zile WHERE sursa = 'calendar' AND data LIKE '2026-11-%'"), calendarInainte);
  assert.strictEqual(numar(db, "SELECT COUNT(*) AS n FROM prezenta WHERE data = '2026-12-02'"), 1, 'decembrie neatins');
  assert.strictEqual(numar(db, 'SELECT COUNT(*) AS n FROM copii'), 1);
  assert.strictEqual(numar(db, 'SELECT COUNT(*) AS n FROM utilizatori'), 1);
});

test('după resetare luna se poate lucra din nou (redevine deschisă, implicit toți prezenți)', async () => {
  const ctx = await construieste();
  await populeaza(ctx);
  await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ luna: '2026-11', confirmare: '2026-11' });
  const stare = d.stareLuna(ctx.db, CONFIG, '2026-11', CLOCK());
  assert.strictEqual(stare.inchisa, false);
  assert.strictEqual(stare.randuri[0].platit, 0);
  const ok = await ctx.a.post('/api/azi').set('x-csrf-token', ctx.csrf).send({ data: '2026-11-05', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(ok.status, 200);
});

test('resetarea scrie o copie JSON cu tot ce a șters, lângă baza de date', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-reset-'));
  try {
    const ctx = await construieste(path.join(dir, 't.db'));
    await populeaza(ctx);
    const r = await ctx.a.post('/api/reseteaza-luna').set('x-csrf-token', ctx.csrf).send({ luna: '2026-11', confirmare: '2026-11' });
    assert.ok(r.body.copie, 'răspunsul spune unde e copia');
    const copie = JSON.parse(fs.readFileSync(path.join(dir, 'backups', r.body.copie), 'utf8'));
    assert.strictEqual(copie.luna, '2026-11');
    assert.strictEqual(copie.plati.length, 1);
    assert.strictEqual(copie.facturi.length, 1);
    assert.strictEqual(copie.prezenta.length, 1);
    ctx.db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('părintele nu poate reseta o lună', async () => {
  const ctx = await construieste();
  const auth = require('../src/auth');
  ctx.db.prepare(
    `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, colector, stare, creat_la)
     VALUES('popescu', ?, 'P', 'parinte', 1, 1, 'activ', 'x')`
  ).run(await auth.hashParola('parola12345'));
  const p = request.agent(ctx.a.app);
  await p.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const csrf = (await p.get('/parinte')).text.match(/data-csrf="([^"]+)"/)[1];
  const r = await p.post('/api/reseteaza-luna').set('x-csrf-token', csrf).send({ luna: '2026-11', confirmare: '2026-11' });
  assert.strictEqual(r.status, 403);
});

test('ecranul Facturi are butonul de resetare a lunii', async () => {
  const ctx = await construieste();
  const p = await ctx.a.get('/facturi?luna=2026-11');
  assert.ok(p.text.includes('data-actiune="reseteaza"'));
});
