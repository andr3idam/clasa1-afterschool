'use strict';
/**
 * Adaugă copii în baza aplicației, fără duplicat (comparație case-insensitive pe nume).
 * Rulare în container:  docker exec -e NUME="Popescu,Ionescu,..." clasa1 node /tmp/adauga-copii.js
 * Numele pot veni și dintr-un fișier JSON:  -e NUME_JSON='["Popescu"]'
 */
const Database = require('better-sqlite3');

const db = new Database(process.env.DB_PATH || '/app/data/clasa1.db');
const nume = (process.env.NUME_JSON ? JSON.parse(process.env.NUME_JSON) : String(process.env.NUME || '').split(','))
  .map((n) => n.trim())
  .filter(Boolean);

if (!nume.length) {
  console.error('Fără nume de adăugat (setează NUME sau NUME_JSON).');
  process.exit(1);
}

const cauta = db.prepare('SELECT id FROM copii WHERE nume = ? COLLATE NOCASE');
const insereaza = db.prepare('INSERT INTO copii(nume, activ, creat_la) VALUES(?,1,?)');
const acum = new Date().toISOString();

let adaugati = [];
let existau = [];
const tx = db.transaction(() => {
  for (const n of nume) {
    const gasit = cauta.get(n);
    if (gasit) {
      existau.push(n);
      continue;
    }
    insereaza.run(n, acum);
    adaugati.push(n);
  }
});
tx();

const total = db.prepare('SELECT COUNT(*) AS c FROM copii').get().c;
console.log(JSON.stringify({ adaugati: adaugati.length, existau: existau.length, totalCopii: total }));
if (existau.length) console.log('deja existau: ' + existau.join(', '));
console.log(
  db
    .prepare('SELECT id, nume, activ FROM copii ORDER BY nume COLLATE NOCASE')
    .all()
    .map((r) => `${r.id}. ${r.nume}${r.activ ? '' : ' (inactiv)'}`)
    .join('\n')
);