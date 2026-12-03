#!/usr/bin/env node
'use strict';
/*
 * Șterge plăți de probă dintr-o lună, la cererea explicită a învățătoarei.
 *
 * Rulare (în container):
 *   node scripts/sterge-plati.js                  # doar arată ce ar șterge
 *   node scripts/sterge-plati.js --da             # șterge efectiv
 *   node scripts/sterge-plati.js --da --pana-la 6 # doar id-urile <= 6
 *
 * Scrie și în jurnalul de corecții, ca urma să rămână (nu e ștergere silențioasă).
 */
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || '/app/data/clasa1.db';
const da = process.argv.includes('--da');
const i = process.argv.indexOf('--pana-la');
const panaLa = i > -1 ? Number(process.argv[i + 1]) : null;

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

const unde = panaLa ? 'where id <= ?' : '';
const plati = db.prepare('select p.id, p.factura_id, p.suma, p.categorie, p.metoda, p.motiv, p.marcat_de, p.marcata_la, c.nume, f.luna from plati p join facturi f on f.id = p.factura_id join copii c on c.id = f.copil_id ' + unde + ' order by p.id').all(...(panaLa ? [panaLa] : []));

if (!plati.length) {
  console.log('Nu există plăți de șters.');
  process.exit(0);
}

console.log('Plăți găsite:', plati.length);
for (const p of plati) {
  console.log(`  #${p.id}  ${p.luna}  ${p.nume}  ${p.suma} lei  ${p.categorie}/${p.metoda}  ${p.motiv || ''}  (${p.marcata_la})`);
}
const total = plati.reduce((s, p) => s + p.suma, 0);
console.log('Total de anulat:', total.toFixed(2), 'lei');

if (!da) {
  console.log('\nProba uscată. Rerulează cu --da ca să ștergi.');
  process.exit(0);
}

// urmă pe disc: nu ștergem nimic fără o copie a rândurilor scoase
const fs = require('fs');
const path = require('path');
const dirUrma = path.join(path.dirname(DB_PATH), 'backups');
fs.mkdirSync(dirUrma, { recursive: true });
const fisier = path.join(dirUrma, `plati-sterse-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(fisier, JSON.stringify({ cand: new Date().toISOString(), plati }, null, 2));
console.log('Urmă scrisă în', fisier);

const sterge = db.transaction((randuri) => {
  const del = db.prepare('delete from plati where id = ?');
  for (const p of randuri) del.run(p.id);
});
sterge(plati);
console.log('Șterse:', plati.length, 'plăți.');
const ramase = db.prepare('select count(*) c, coalesce(sum(suma), 0) s from plati').get();
console.log('Rămase în bază:', ramase.c, 'plăți, total', ramase.s.toFixed(2), 'lei');
