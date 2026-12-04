'use strict';

// Sesiune glisantă: 30 de zile de la ULTIMA folosire (config.zileSesiune), nu de la login.
// Tokenul e re-semnat cel mult o dată pe oră; în același interval, cererile primesc exact
// același token, ca să nu se calce pe cookie una alteia.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const auth = require('../src/auth');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');

const ORA = 3600 * 1000;
const ZI = 24 * ORA;
const SECRET = 's';

async function lume({ zileSesiune } = {}) {
  const config = incarcaConfig(null);
  config.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
  if (zileSesiune) config.zileSesiune = zileSesiune;
  const db = openDb(':memory:');
  await seedInvatatoare(db, config);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  const ceas = { acum: Date.parse('2026-12-04T09:10:00Z') };
  const app = createApp({
    db,
    config,
    basePath: '',
    sessionSecret: SECRET,
    clock: () => new Date(ceas.acum),
  });
  const user = db.prepare('SELECT * FROM utilizatori WHERE rol = ?').get('invatatoare');
  return { app, db, ceas, user };
}

/** Cookie-ul unei sesiuni emise `varstaMs` în urmă (în trecut). */
function cookieVechi(user, acum, varstaMs, ttl = 30 * ZI) {
  const emis = acum - varstaMs;
  return 'c1sid=' + auth.tokenSesiune(user.id, ttl, SECRET, user.sesiune_ver || 0, 0, emis);
}

function tokenNou(r) {
  const c = (r.headers['set-cookie'] || []).find((x) => x.startsWith('c1sid='));
  return c ? c.split(';')[0].slice('c1sid='.length) : null;
}

test('o sesiune proaspătă nu rescrie cookie-ul la fiecare cerere', async () => {
  const { app, ceas, user } = await lume();
  const r = await request(app).get('/azi').set('Cookie', cookieVechi(user, ceas.acum, 0));
  assert.strictEqual(r.status, 200);
  assert.strictEqual(tokenNou(r), null, 'nu are rost Set-Cookie dacă mai are 30 de zile');
});

test('după o oră de folosire, sesiunea se prelungește la 30 de zile din momentul cererii', async () => {
  const { app, ceas, user } = await lume();
  const r = await request(app).get('/azi').set('Cookie', cookieVechi(user, ceas.acum, 2 * ORA));
  assert.strictEqual(r.status, 200);
  const nou = tokenNou(r);
  assert.ok(nou, 'cookie-ul e rescris');
  const p = auth.citesteToken(nou, SECRET, ceas.acum);
  assert.ok(p, 'tokenul nou e valid');
  const ramas = p.exp - ceas.acum;
  assert.ok(ramas > 30 * ZI - ORA && ramas <= 30 * ZI + ORA, `expiră peste ~30 de zile (are ${ramas / ZI})`);
});

test('30 de zile de la ultima folosire: 29 de zile de inactivitate nu te scot', async () => {
  const { app, ceas, user } = await lume();
  ceas.acum += 29 * ZI;
  const r = await request(app).get('/azi').set('Cookie', cookieVechi(user, ceas.acum, 29 * ZI));
  assert.strictEqual(r.status, 200, 'încă logat');
  const p = auth.citesteToken(tokenNou(r), SECRET, ceas.acum);
  assert.ok(p && p.exp - ceas.acum > 29 * ZI, 'și i se mai dau 30 de zile de la acum');
});

test('31 de zile fără nicio cerere: sesiunea a căzut, te duce la login', async () => {
  const { app, ceas, user } = await lume();
  ceas.acum += 31 * ZI;
  const r = await request(app).get('/azi').set('Cookie', cookieVechi(user, ceas.acum, 31 * ZI));
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/login/);
});

test('două cereri în același interval primesc același token (nu se calcă pe cookie)', async () => {
  const { app, ceas, user } = await lume();
  const c = cookieVechi(user, ceas.acum, 3 * ORA);
  const a = await request(app).get('/azi').set('Cookie', c);
  const b = await request(app).get('/azi').set('Cookie', c);
  assert.strictEqual(tokenNou(a), tokenNou(b));
});

test('reînnoirea nu strică CSRF-ul cererii în curs: POST-ul vechi trece, apoi merge cu tokenul nou', async () => {
  const { app, ceas, user } = await lume();
  const vechi = cookieVechi(user, ceas.acum, 3 * ORA);
  const csrfVechi = auth.csrfPentru(SECRET, vechi.slice('c1sid='.length));
  const r1 = await request(app)
    .post('/api/prezenta')
    .set('Cookie', vechi)
    .set('x-csrf-token', csrfVechi)
    .send({ copil_id: 1, data: '2026-12-04', prezent: 1 });
  assert.ok(r1.status !== 403 && r1.status < 500, 'POST-ul cu tokenul vechi nu e respins de reînnoire');

  const nou = tokenNou(r1);
  assert.ok(nou, 'răspunsul aduce tokenul reînnoit');
  const csrfNou = auth.csrfPentru(SECRET, nou);
  const r2 = await request(app)
    .post('/api/prezenta')
    .set('Cookie', 'c1sid=' + nou)
    .set('x-csrf-token', csrfNou)
    .send({ copil_id: 1, data: '2026-12-04', prezent: 1 });
  assert.ok(r2.status !== 403 && r2.status < 500, 'tokenul nou e acceptat');
});
