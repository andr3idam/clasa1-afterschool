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

const month = process.env.MONTH;
if (!/^\d{4}-\d{2}$/.test(String(month))) {
  console.error('Lipsește LUNA (YYYY-MM).');
  process.exit(1);
}
const list = JSON.parse(process.env.PRESENT || '[]');
if (!Array.isArray(list) || !list.length) {
  console.error('Lipsește PREZENTE (JSON: [{"nume":"Popescu","zile":1}]).');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');

const schoolDays = h.daysOfMonth(month).filter((d) => h.weekdayDefaultSchool(d) === 1);
const findChild = db.prepare('SELECT * FROM children WHERE name = ? COLLATE NOCASE');
const writeAttendance = db.prepare(
  `INSERT INTO attendance(child_id, date, present, meal_order) VALUES(?,?,?,0)
   ON CONFLICT(child_id, date) DO UPDATE SET present = excluded.present, meal_order = 0`
);
const writeDay = db.prepare(
  `INSERT INTO days(date, school, menu, recorded_by, recorded_at) VALUES(?,1,NULL,NULL,?)
   ON CONFLICT(date) DO UPDATE SET school = 1, recorded_at = excluded.recorded_at`
);

const now = new Date().toISOString();
const report = [];
const missing = [];

const tx = db.transaction(() => {
  for (const d of schoolDays) writeDay.run(d, now);
  for (const entry of list) {
    const child = findChild.get(entry.name);
    if (!child) {
      missing.push(entry.name);
      continue;
    }
    const countLabel = Math.max(0, Math.min(Number(entry.days) || 0, schoolDays.length));
    schoolDays.forEach((d, i) => writeAttendance.run(child.id, d, i < countLabel ? 1 : 0));
    report.push({ name: child.name, daysPresent: countLabel });
  }
});

tx();

console.log(JSON.stringify({ month, schoolDayCount: schoolDays.length, updated: report.length, missing }, null, 1));
console.log(report.map((r) => `${r.name}: ${r.daysPresent} zile`).join('\n'));