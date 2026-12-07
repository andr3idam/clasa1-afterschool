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

const date = String(process.env.DATE || '').trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error('Lipsește DATA (YYYY-MM-DD).');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const info = cal.nonworkingDays(cal.schoolYearFor(date) || '').get(date) || null;
if (!info) {
  console.error(`${date} nu este zi liberă în calendarul școlar — nu fac nimic.`);
  process.exit(1);
}

const before = {
  days: db.prepare('SELECT * FROM days WHERE date = ?').get(date) || null,
  attendance: db.prepare('SELECT COUNT(*) AS n FROM attendance WHERE date = ?').get(date).n,
};

const tx = db.transaction(() => {
  db.prepare('DELETE FROM attendance WHERE date = ?').run(date);
  db.prepare(
    `INSERT INTO days(date, school, menu, description, source, recorded_by, recorded_at) VALUES(?,0,NULL,?,'calendar',NULL,?)
     ON CONFLICT(date) DO UPDATE SET school = 0, description = excluded.description, source = 'calendar', recorded_at = excluded.recorded_at`
  ).run(date, info.name, new Date().toISOString());
});
tx();

const after = {
  days: db.prepare('SELECT * FROM days WHERE date = ?').get(date),
  attendance: db.prepare('SELECT COUNT(*) AS n FROM attendance WHERE date = ?').get(date).n,
};
console.log(JSON.stringify({ date, free: info.name, before, after }, null, 1));
