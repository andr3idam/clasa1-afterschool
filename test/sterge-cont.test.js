'use strict';

// Ștergerea unui cont (nu doar dezactivare). Ce trebuie să rămână în urmă: copilul, facturile
// și plățile — inclusiv „cine a marcat" plata, ca istoricul să nu rămână fără autor.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp, seedInvatatoare } = require('../src/app');
const { openDb } = require('../src/db');
const { incarcaConfig } = require('../src/config');
const d = require('../src/data');

const CLOCK = () => new Date('2026-12-03T12:00:00Z');

async function lume() {
  const config = incarcaConfig(null);
  config.invatatoare = { utilizator: 'invatatoare', parolaInitiala: 'parola12345' };
  const db = openDb(':memory:');
  await seedInvatatoare(db, config);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Ionescu Radu', 1, 'x')").run();
  const hash = await bcrypt.hash('parola12345', 4);
  db.prepare(
    "INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la) VALUES('popescu',?,'Popescu Ana','parinte',1,'activ','x')"
  ).run(hash);
  db.prepare(
    "INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la) VALUES('ionescu',?,'Ionescu Radu','parinte',2,'activ','x')"
  ).run(hash);
  d.aplicaCalendar(db, CLOCK());
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  const prof = request.agent(app);
  await prof.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const popescu = db.prepare("SELECT * FROM utilizatori WHERE nume_utilizator='popescu'").get();
  const ionescu = db.prepare("SELECT * FROM utilizatori WHERE nume_utilizator='ionescu'").get();
  return { db, app, prof, popescu, ionescu, config };
}

function login(app, user) {
  const a = request.agent(app);
  return a.post('/login').type('form').send({ utilizator: user, parola: 'parola12345' }).then(() => a);
}

test('învățătoarea poate șterge un cont de părinte', async () => {
  const { db, prof, popescu } = await lume();
  const r = await prof.post('/api/utilizator/sterge').set('x-csrf-token', await csrf(prof)).send({ id: popescu.id });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.ok, true);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM utilizatori WHERE id = ?').get(popescu.id).c, 0);
});

test('contul șters nu se mai poate autentifica, dar copilul rămâne', async () => {
  const { db, app, prof, popescu } = await lume();
  await prof.post('/api/utilizator/sterge').set('x-csrf-token', await csrf(prof)).send({ id: popescu.id });
  const r = await request(app).post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  assert.strictEqual(r.status, 401, 'login refuzat');
  assert.match(r.text, /Intrare/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM copii').get().c, 2, 'copiii rămân amândoi');
});

test('istoricul plăților păstrează numele autorului după ștergerea contului', async () => {
  const { db, app, prof, ionescu, config } = await lume();
  // Ionescu devine colector ca să poată marca un transfer pe masa copilului lui; apoi îi ștergem contul.
  db.prepare('UPDATE utilizatori SET colector = 1 WHERE id = ?').run(ionescu.id);
  d.scrieZi(db, 2, '2026-12-02', { prezent: 1, comanda: 1 });
  d.asiguraFacturiProvizorii(db, config, '2026-12', CLOCK());
  const parinte = await login(app, 'ionescu');
  const csrfP = await csrf(parinte);
  const factura = db.prepare('SELECT * FROM facturi WHERE copil_id = 2 AND luna = ?').get('2026-12');
  assert.ok(factura, 'factura provizorie există');
  const r = await parinte
    .post('/api/plata')
    .set('x-csrf-token', csrfP)
    .send({ facturaId: factura.id, suma: 20, metoda: 'transfer', categorie: 'masa' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));

  const inainte = d.platiFactura(db, factura.id);
  assert.strictEqual(inainte[0].autor, 'Ionescu Radu');

  await prof.post('/api/utilizator/sterge').set('x-csrf-token', await csrf(prof)).send({ id: ionescu.id });

  const dupa = d.platiFactura(db, factura.id);
  assert.strictEqual(dupa.length, 1, 'plata rămâne');
  assert.strictEqual(dupa[0].autor, 'Ionescu Radu', 'autorul rămâne scris, deși contul nu mai există');
  assert.strictEqual(dupa[0].marcat_de, null);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM plati').get().c, 1);
});

test('contul învățătoarei nu se poate șterge', async () => {
  const { db, prof } = await lume();
  const eu = db.prepare("SELECT * FROM utilizatori WHERE rol='invatatoare'").get();
  const r = await prof.post('/api/utilizator/sterge').set('x-csrf-token', await csrf(prof)).send({ id: eu.id });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.eroare, /nu se poate șterge/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM utilizatori WHERE rol=?').get('invatatoare').c, 1);
});

test('un părinte nu poate șterge conturi', async () => {
  const { db, app, ionescu } = await lume();
  const p = await login(app, 'popescu');
  const r = await p.post('/api/utilizator/sterge').set('x-csrf-token', await csrf(p)).send({ id: ionescu.id });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM utilizatori WHERE id=?').get(ionescu.id).c, 1);
});

test('conturile dezactivate apar pe /copii și pot fi reactivate sau șterse', async () => {
  const { db, prof, ionescu } = await lume();
  db.prepare("UPDATE utilizatori SET stare = 'dezactivat' WHERE id = ?").run(ionescu.id);
  const pagina = await prof.get('/copii');
  assert.match(pagina.text, /Conturi dezactivate/);
  assert.match(pagina.text, /data-stare="\d+" data-valoare="activ"/);
  assert.match(pagina.text, /data-sterge="\d+"/);

  const r = await prof
    .post('/api/utilizator/stare')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: ionescu.id, stare: 'activ' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT stare FROM utilizatori WHERE id=?').get(ionescu.id).stare, 'activ');
});

/** CSRF-ul paginii: îl luăm din HTML-ul primei pagini autenticate care îl are. */
async function csrf(agent) {
  for (const cale of ['/azi', '/copii', '/parinte', '/plati']) {
    const r = await agent.get(cale);
    const m = /data-csrf="([^"]+)"/.exec(r.text);
    if (m) return m[1];
  }
  throw new Error('nicio pagină nu a dat data-csrf');
}
