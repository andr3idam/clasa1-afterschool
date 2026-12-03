'use strict';

// Engleza are coloana ei în Facturi și în raportul printat: Afterschool + Engleză + Masă = Total.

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
const CLOCK = () => new Date('2026-12-03T12:00:00Z'); // joi; 1 dec liber, 2 dec miercuri

async function pagina(cale) {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare('UPDATE utilizatori SET parola_temporara = 0').run();
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  d.scrieZi(db, 1, '2026-12-02', { prezent: 1, comanda: 1 });
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ utilizator: 'invatatoare', parola: 'parola12345' });
  return (await a.get(cale)).text;
}

// Ana: 2 zile × 30 = 60 afterschool, 1 lecție = 20 engleză, 1 porție = 20 masă, total 100
for (const cale of ['/facturi', '/facturi/print']) {
  test(`${cale}: antet cu coloanele Afterschool, Engleză, Masă`, async () => {
    const t = await pagina(cale);
    const antet = t.match(/<thead>[\s\S]*?<\/thead>/)[0];
    assert.match(antet, /Afterschool[\s\S]*Engleză[\s\S]*Masă[\s\S]*Total/);
  });

  test(`${cale}: rândul copilului are afterschool fără engleză, engleza separat`, async () => {
    const t = await pagina(cale);
    const rand = t.match(/<tr>\s*<td>Popescu Ana[\s\S]*?<\/tr>/)[0].replace(/<span class="det-mobil">[\s\S]*?<\/span>/, '');
    const sume = [...rand.matchAll(/([\d.]+,\d{2}) lei/g)].map((m) => m[1]);
    assert.deepStrictEqual(sume.slice(0, 4), ['60,00', '20,00', '20,00', '100,00']);
  });

  test(`${cale}: totalul de jos are suma pe fiecare coloană`, async () => {
    const t = await pagina(cale);
    const jos = t.match(/<tfoot>[\s\S]*?<\/tfoot>/)[0];
    const sume = [...jos.matchAll(/([\d.]+,\d{2}) lei/g)].map((m) => m[1]);
    assert.deepStrictEqual(sume.slice(0, 4), ['60,00', '20,00', '20,00', '100,00']);
  });
}

test('/facturi pe telefon: linia de detaliu arată și engleza în lei', async () => {
  const t = await pagina('/facturi');
  assert.match(t, /class="det-mobil"[^]*?engleză 20,00 lei/);
});
