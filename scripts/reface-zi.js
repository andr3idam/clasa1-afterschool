'use strict';
/**
 * Curăță o zi din urmă: o trece pe liber (calendar) și șterge notările de prezență.
 * Folosit când un import automat a scris program într-o zi care e, de fapt, liberă.
 *
 * Rulare în container:
 *   docker exec -e NODE_PATH=/app/node_modules -w /app -e DATA=2026-11-30 clasa1 node /tmp/reface-zi.js
 */
const { openDb } = require('/app/src/db');
const cal = require('/app/src/calendar');

const data = String(process.env.DATA || '').trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
  console.error('Lipsește DATA (YYYY-MM-DD).');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const info = cal.zileNelucratoare(cal.anScolarPentru(data) || '').get(data) || null;
if (!info) {
  console.error(`${data} nu este zi liberă în calendarul școlar — nu fac nimic.`);
  process.exit(1);
}

const inainte = {
  zile: db.prepare('SELECT * FROM zile WHERE data = ?').get(data) || null,
  prezenta: db.prepare('SELECT COUNT(*) AS n FROM prezenta WHERE data = ?').get(data).n,
};

const tx = db.transaction(() => {
  db.prepare('DELETE FROM prezenta WHERE data = ?').run(data);
  db.prepare(
    `INSERT INTO zile(data, scoala, meniu, descriere, sursa, notat_de, notat_la) VALUES(?,0,NULL,?,'calendar',NULL,?)
     ON CONFLICT(data) DO UPDATE SET scoala = 0, descriere = excluded.descriere, sursa = 'calendar', notat_la = excluded.notat_la`
  ).run(data, info.nume, new Date().toISOString());
});
tx();

const dupa = {
  zile: db.prepare('SELECT * FROM zile WHERE data = ?').get(data),
  prezenta: db.prepare('SELECT COUNT(*) AS n FROM prezenta WHERE data = ?').get(data).n,
};
console.log(JSON.stringify({ data, liber: info.nume, inainte, dupa }, null, 1));
