'use strict';
/**
 * Loads the attendance of a past month for the existing children.
 * For each child: the first N program days of the month = present, the rest = absent, no meal.
 * Program days are computed with the same rule as the app (Monday–Friday, `helpers.weekdayDefaultSchool`).
 *
 * Run in the container:
 *   docker exec -e NODE_PATH=/app/node_modules -e LUNA=2026-11 \
 *     -e PREZENTE='[{"name":"Popescu","days":1}]' clasa1 node /tmp/add-previous-month.js
 */
const { openDb } = require('/app/src/db');
const h = require('/app/src/helpers');

const month = process.env.LUNA;
if (!/^\d{4}-\d{2}$/.test(String(month))) {
  console.error('LUNA is missing (YYYY-MM).');
  process.exit(1);
}
const list = JSON.parse(process.env.PREZENTE || '[]');
if (!Array.isArray(list) || !list.length) {
  console.error('PREZENTE is missing (JSON: [{"name":"Popescu","days":1}] or the old nume/zile keys).');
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
  for (const raw of list) {
    // input accepts the old Romanian keys too (nume/zile)
    const entry = { name: raw.name ?? raw.nume, days: raw.days ?? raw.zile };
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
console.log(report.map((r) => `${r.name}: ${r.daysPresent} days`).join('\n'));
