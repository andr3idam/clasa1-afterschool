'use strict';

// Cardul de pe Plăți (învățătoarea): răspunde la „cât mai am de încasat de la copilul ăsta?".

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
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // 2 zile cu program (2, 3 dec), 2 dec = miercuri

async function construieste() {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  d.scrieZi(db, 1, '2026-12-02', { prezent: 1, comanda: 1 }); // 1 porție
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const csrf = (await a.get('/azi')).text.match(/data-csrf="([^"]+)"/)[1];
  await a.get('/plati');
  const fid = db.prepare('SELECT id FROM facturi').get().id;
  return { db, a, csrf, fid };
}
const card = (html) => html.match(/<div class="plata[ "][\s\S]*?<!-- \/plata -->/)[0];

// Ana: afterschool 60 + engleză 20 = 80 la învățătoare; masă 20; total părinte 100
test('neplătit: „De încasat 80,00 lei" + butonul „Achitat"; detaliul afterschool + engleză; fără totalul de 100', async () => {
  const { a } = await construieste();
  const c = card((await a.get('/plati')).text);
  assert.match(c, /De încasat[\s\S]*?80,00 lei/);
  assert.match(c, /data-plata="cash"[^>]*>Achitat</);
  assert.ok(!/Cash primit|Transfer primit/.test(c));
  assert.match(c, /afterschool 60,00 lei \+ engleză 20,00 lei/);
  assert.ok(!c.includes('100,00 lei'), 'totalul părintelui nu e pe cardul învățătoarei');
  assert.ok(!/PLĂTIT|plătit 0,00/.test(c), 'fără „plătit 0,00"');
});

test('plătit parțial: pastila „Parțial", rest 50,00 lei, spune cât a dat, butonul rămâne', async () => {
  const { a, csrf, fid } = await construieste();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: fid, suma: 30, metoda: 'cash' });
  const c = card((await a.get('/plati')).text);
  assert.match(c, /Parțial[\s\S]*?50,00 lei/);
  assert.match(c, /data-plata="cash"[^>]*>Achitat</);
  assert.match(c, /a dat deja 30,00 lei/);
});

test('achitat: „✓ Achitat 80,00 lei", fără buton', async () => {
  const { a, csrf, fid } = await construieste();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: fid, suma: 80, metoda: 'cash' });
  const c = card((await a.get('/plati')).text);
  assert.match(c, /✓ Achitat[\s\S]*?80,00 lei/);
  assert.ok(!c.includes('data-plata="cash"'));
});

test('masa: rândul ei, cu suma și unde se plătește', async () => {
  const { a } = await construieste();
  const c = card((await a.get('/plati')).text);
  assert.match(c, /class="pr pr-masa"[\s\S]*?Masă[\s\S]*?la colector[\s\S]*?20,00 lei/);
});

test('structura: stare pe card + pastilă, rânduri Învățătoare și Masă aliniate', async () => {
  const { a, csrf, fid } = await construieste();
  let c = card((await a.get('/plati')).text);
  assert.match(c, /class="plata stare-datorie"/);
  assert.match(c, /class="pastila datorie">De încasat</);
  assert.match(c, /class="pr pr-inv[ "][\s\S]*?Învățătoare[\s\S]*?class="pr-suma"/);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: fid, suma: 30, metoda: 'cash' });
  c = card((await a.get('/plati')).text);
  assert.match(c, /class="plata stare-partial"/);
  assert.match(c, /class="pastila partial">Parțial</);
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: fid, suma: 50, metoda: 'cash' });
  c = card((await a.get('/plati')).text);
  assert.match(c, /class="plata stare-achitat"/);
  assert.match(c, /class="pastila ok">✓ Achitat</);
});

test('istoricul e strâns sub „Încasări (n)" și are data', async () => {
  const { a, csrf, fid } = await construieste();
  await a.post('/api/plata').set('x-csrf-token', csrf).send({ facturaId: fid, suma: 30, metoda: 'cash' });
  const c = card((await a.get('/plati')).text);
  assert.match(c, /<details class="istoric">\s*<summary>Încasări \(1\)<\/summary>/);
  assert.match(c, /3 decembrie · 30,00 lei cash/);
  assert.ok(c.includes('data-corectie="1"'), 'corecția rămâne');
});

test('fără engleză: detaliul nu pomenește engleza', async () => {
  const db = openDb(':memory:');
  const cfg = { ...CONFIG, pretEnglezaLectie: 0 };
  await seedInvatatoare(db, cfg);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  const app = createApp({ db, config: cfg, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  const c = card((await a.get('/plati')).text);
  assert.ok(!/engleză/.test(c));
});
