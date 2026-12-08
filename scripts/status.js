'use strict';
/**
 * Status report (read-only), useful for checks after a deploy.
 * Rulare: docker exec -e NODE_PATH=/app/node_modules -w /app clasa1 node /tmp/status.js
 * Optional: -e LUNA=2026-11 for details on one month.
 */
const { openDb } = require('/app/src/db');
const d = require('/app/src/data');
const { loadConfig } = require('/app/src/config');

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const cfg = loadConfig(process.env.CONFIG_PATH || '/app/config/config.json');

const month = process.env.LUNA || null;
const output = {
  children: db.prepare('SELECT COUNT(*) AS c FROM children').get().c,
  active_children: d.listChildren(db).length,
  users: db.prepare('SELECT username, role, state, collector FROM users').all(),
  recorded_days: db.prepare('SELECT COUNT(*) AS c FROM days').get().c,
  calendar_days: db.prepare("SELECT COUNT(*) AS c FROM days WHERE source = 'calendar'").get().c,
  manual_recorded_days: db.prepare("SELECT COUNT(*) AS c FROM days WHERE source IS NULL OR source = 'manual'").get().c,
  attendance_rows: db.prepare('SELECT COUNT(*) AS c FROM attendance').get().c,
  closed_months: db
    .prepare('SELECT month FROM months WHERE closed = 1')
    .all()
    .map((r) => r.month),
  invoices: db.prepare('SELECT COUNT(*) AS c FROM invoices').get().c,
  payments: db.prepare('SELECT COUNT(*) AS c FROM payments').get().c,
  user_version: db.pragma('user_version')[0].user_version,
};

if (month) {
  const monthInfo = d.monthState(db, cfg, month, new Date());
  const calc = d.daysForCalculation(db, month, new Date());
  output.month = {
    month,
    closed: monthInfo.closed,
    school_days: calc.included.length,
    unrecorded_days: calc.unrecorded.length,
    free_days: calc.free.map((z) => z.description || (z.weekend ? 'weekend' : 'day off')),
    totals: monthInfo.totals,
    per_child: monthInfo.rows.map((r) => `${r.name}: ${r.daysPresent} days, ${r.portions} portions, ${r.total} lei`),
  };
}

console.log(JSON.stringify(output, null, 1));
