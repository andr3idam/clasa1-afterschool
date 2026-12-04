'use strict';

// Ștergerea unui copil din listă. Fără plăți = simplu. Cu plăți în istoric, serverul cere numele
// copilului scris de mână, ca ștergerea să nu fie o atingere din greșeală pe telefon.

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
  d.aplicaCalendar(db, CLOCK());
  d.scrieZi(db, 1, '2026-12-02', { prezent: 1, comanda: 1 });
  d.scrieZi(db, 2, '2026-12-02', { prezent: 1, comanda: 0 });

  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  const prof = request.agent(app);
  await prof.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  return { db, app, prof, config };
}

async function csrf(agent) {
  for (const cale of ['/copii', '/azi', '/parinte']) {
    const r = await agent.get(cale);
    const m = /data-csrf="([^"]+)"/.exec(r.text);
    if (m) return m[1];
  }
  throw new Error('fără data-csrf');
}

test('un copil fără plăți se șterge cu prezența și conturile lui', async () => {
  const { db, prof } = await lume();
  const r = await prof.post('/api/copil/sterge').set('x-csrf-token', await csrf(prof)).send({ id: 1 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM copii WHERE id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM prezenta WHERE copil_id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM utilizatori WHERE copil_id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM copii').get().c, 1, 'celălalt copil rămâne');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM prezenta WHERE copil_id = 2').get().c, 1);
});

test('cu plăți în istoric, ștergerea fără numele scris e refuzată (400)', async () => {
  const { db, prof, config } = await lume();
  d.asiguraFacturiProvizorii(db, config, '2026-12', CLOCK());
  const f = db.prepare('SELECT * FROM facturi WHERE copil_id = 1').get();
  db.prepare("INSERT INTO plati(factura_id, suma, metoda, categorie, marcat_de, marcat_de_nume, marcata_la) VALUES(?,30,'cash','invatatoare',1,'Învățătoare','2026-12-03')").run(f.id);

  const r = await prof.post('/api/copil/sterge').set('x-csrf-token', await csrf(prof)).send({ id: 1 });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.eroare, /are o plată/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM copii WHERE id = 1').get().c, 1, 'rămâne neatins');

  const r2 = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 1, confirmare: 'Alt nume' });
  assert.strictEqual(r2.status, 400, 'alt nume nu ajunge');
});

test('cu numele scris corect, copilul dispare împreună cu facturile și plățile lui', async () => {
  const { db, prof, config } = await lume();
  d.asiguraFacturiProvizorii(db, config, '2026-12', CLOCK());
  const facturi = db.prepare('SELECT * FROM facturi').all();
  db.prepare("INSERT INTO plati(factura_id, suma, metoda, categorie, marcat_de, marcat_de_nume, marcata_la) VALUES(?,30,'cash','invatatoare',1,'Învățătoare','2026-12-03')")
    .run(facturi.find((f) => f.copil_id === 1).id);

  const r = await prof
    .post('/api/copil/sterge')
    .set('x-csrf-token', await csrf(prof))
    .send({ id: 1, confirmare: ' Popescu Ana ' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM copii WHERE id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM facturi WHERE copil_id = 1').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM plati').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM facturi').get().c, 1, 'factura celuilalt copil rămâne');
});

test('un părinte nu poate șterge un copil', async () => {
  const { db, app } = await lume();
  const p = request.agent(app);
  await p.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const r = await p.post('/api/copil/sterge').set('x-csrf-token', await csrf(p)).send({ id: 1 });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM copii WHERE id = 1').get().c, 1);
});

test('copil inexistent → 404', async () => {
  const { prof } = await lume();
  const r = await prof.post('/api/copil/sterge').set('x-csrf-token', await csrf(prof)).send({ id: 999 });
  assert.strictEqual(r.status, 404);
});

test('/copii arată butonul de ștergere și numărul de plăți', async () => {
  const { db, prof, config } = await lume();
  d.asiguraFacturiProvizorii(db, config, '2026-12', CLOCK());
  const f = db.prepare('SELECT * FROM facturi WHERE copil_id = 1').get();
  db.prepare("INSERT INTO plati(factura_id, suma, metoda, categorie, marcat_de, marcat_de_nume, marcata_la) VALUES(?,30,'cash','invatatoare',1,'Învățătoare','2026-12-03')").run(f.id);
  const r = await prof.get('/copii');
  assert.match(r.text, /data-sterge-copil="1"/);
  assert.match(r.text, /data-nume="Popescu Ana" data-plati="1" data-suma="30,00 lei"/);
});
