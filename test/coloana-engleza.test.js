'use strict';

// Facturi + raportul printat (ecranele învățătoarei): Afterschool, Engleză, Învățătoare (= cele două, o singură plată),
// Masă. Totalul general (cu masa) e doar pentru părinte, nu apare la învățătoare.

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
const sumeDin = (html) => [...html.matchAll(/([\d.]+,\d{2}) lei/g)].map((m) => m[1]);

// Ana: 2 zile × 30 = 60 afterschool, 1 lecție = 20 engleză → 80 învățătoare; 1 porție = 20 masă
for (const cale of ['/facturi', '/facturi/print']) {
  test(`${cale}: antet Afterschool, Engleză, Învățătoare, Masă — fără Total`, async () => {
    const t = await pagina(cale);
    const antet = t.match(/<thead>[\s\S]*?<\/thead>/)[0];
    assert.match(antet, /Afterschool[\s\S]*Engleză[\s\S]*Învățătoare[\s\S]*Masă/);
    assert.ok(!/>Total</.test(antet), 'fără coloana Total');
  });

  test(`${cale}: rândul copilului — 60 + 20 = 80 la învățătoare, 20 la masă`, async () => {
    const t = await pagina(cale);
    const rand = t.match(/<tr>\s*<td>Popescu Ana[\s\S]*?<\/tr>/)[0].replace(/<span class="det-mobil">[\s\S]*?<\/span>/, '');
    assert.deepStrictEqual(sumeDin(rand).slice(0, 4), ['60,00', '20,00', '80,00', '20,00']);
    assert.ok(!sumeDin(rand).includes('100,00'), 'nu apare totalul general');
  });

  test(`${cale}: rândul de total are aceleași coloane`, async () => {
    const t = await pagina(cale);
    const jos = t.match(/<tfoot>[\s\S]*?<\/tfoot>/)[0];
    assert.deepStrictEqual(sumeDin(jos).slice(0, 4), ['60,00', '20,00', '80,00', '20,00']);
  });

  test(`${cale}: nicăieri „Total general" / „Total lună"`, async () => {
    const t = await pagina(cale);
    assert.ok(!/Total general|Total lună/.test(t));
  });
}

test('/facturi pe telefon: detaliul arată afterschool, engleză și masă', async () => {
  const t = await pagina('/facturi');
  assert.match(t, /class="det-mobil"[^]*?afterschool 60,00 lei · engleză 20,00 lei · masă 20,00 lei/);
});

test('/facturi: cardul de sus are Învățătoare și Masă, fără totalul general', async () => {
  const t = await pagina('/facturi');
  const card = t.match(/<div class="totaluri card">\s*<div>\s*<span class="eticheta">Învățătoare[\s\S]*?<\/div>\s*<\/div>/)[0];
  assert.ok(card.includes('80,00 lei'));
  assert.ok(card.includes('afterschool + engleză'));
  assert.ok(!card.includes('100,00 lei'));
});

test('părintele vede în continuare totalul general', async () => {
  const db = openDb(':memory:');
  await seedInvatatoare(db, CONFIG);
  db.prepare("INSERT INTO copii(nume, activ, creat_la) VALUES('Popescu Ana', 1, 'x')").run();
  d.aplicaCalendar(db, CLOCK());
  d.scrieZi(db, 1, '2026-12-02', { prezent: 1, comanda: 1 });
  const auth = require('../src/auth');
  db.prepare(`INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la)
     VALUES('popescu', ?, 'P', 'parinte', 1, 'activ', 'x')`).run(await auth.hashParola('parola12345'));
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: CLOCK });
  const p = request.agent(app);
  await p.post('/login').type('form').send({ utilizator: 'popescu', parola: 'parola12345' });
  const t = (await p.get('/parinte')).text;
  assert.ok(t.includes('Total luna'));
  assert.ok(t.includes('100,00 lei'));
});
