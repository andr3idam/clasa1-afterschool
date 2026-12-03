'use strict';
/**
 * Bagă prezența unei luni trecute pentru copiii existenți.
 * Pentru fiecare copil: primele N zile de program ale lunii = prezent, restul = absent, fără masă.
 * Zilele de program se calculează cu aceeași regulă ca aplicația (luni–vineri, `helpers.scoalaImplicit`).
 *
 * Rulare în container:
 *   docker exec -e NODE_PATH=/app/node_modules -e LUNA=2026-11 \
 *     -e PREZENTE='[{"nume":"Popescu","zile":1}]' clasa1 node /tmp/adauga-precedent.js
 */
const { openDb } = require('/app/src/db');
const h = require('/app/src/helpers');

const luna = process.env.LUNA;
if (!/^\d{4}-\d{2}$/.test(String(luna))) {
  console.error('Lipsește LUNA (YYYY-MM).');
  process.exit(1);
}
const lista = JSON.parse(process.env.PREZENTE || '[]');
if (!Array.isArray(lista) || !lista.length) {
  console.error('Lipsește PREZENTE (JSON: [{"nume":"Popescu","zile":1}]).');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');

const zileScoala = h.zileleLunii(luna).filter((d) => h.scoalaImplicit(d) === 1);
const cautaCopil = db.prepare('SELECT * FROM copii WHERE nume = ? COLLATE NOCASE');
const scriePrezenta = db.prepare(
  `INSERT INTO prezenta(copil_id, data, prezent, comanda) VALUES(?,?,?,0)
   ON CONFLICT(copil_id, data) DO UPDATE SET prezent = excluded.prezent, comanda = 0`
);
const scrieZi = db.prepare(
  `INSERT INTO zile(data, scoala, meniu, notat_de, notat_la) VALUES(?,1,NULL,NULL,?)
   ON CONFLICT(data) DO UPDATE SET scoala = 1, notat_la = excluded.notat_la`
);

const acum = new Date().toISOString();
const raport = [];
const lipsa = [];

const tx = db.transaction(() => {
  for (const d of zileScoala) scrieZi.run(d, acum);
  for (const intrare of lista) {
    const copil = cautaCopil.get(intrare.nume);
    if (!copil) {
      lipsa.push(intrare.nume);
      continue;
    }
    const cate = Math.max(0, Math.min(Number(intrare.zile) || 0, zileScoala.length));
    zileScoala.forEach((d, i) => scriePrezenta.run(copil.id, d, i < cate ? 1 : 0));
    raport.push({ nume: copil.nume, zilePrezente: cate });
  }
});

tx();

console.log(JSON.stringify({ luna, zileProgram: zileScoala.length, actualizati: raport.length, lipsa }, null, 1));
console.log(raport.map((r) => `${r.nume}: ${r.zilePrezente} zile`).join('\n'));