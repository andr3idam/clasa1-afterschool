#!/usr/bin/env node
'use strict';
/*
 * Deletes test payments from a month, at the teacher's explicit request.
 *
 * Run (in the container):
 *   node scripts/delete-payments.js                  # only shows what it would delete
 *   node scripts/delete-payments.js --da             # actually deletes (--da = yes)
 *   node scripts/delete-payments.js --da --pana-la 6 # only ids <= 6
 *
 * Also writes a trace file, so a record remains (not a silent deletion).
 */
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || '/app/data/clasa1.db';
const yes = process.argv.includes('--da');
const i = process.argv.indexOf('--pana-la');
const upToId = i > -1 ? Number(process.argv[i + 1]) : null;

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

const where = upToId ? 'where id <= ?' : '';
const payments = db
  .prepare(
    'select p.id, p.invoice_id, p.amount, p.category, p.method, p.reason, p.marked_by, p.marked_at, c.name, f.month from payments p join invoices f on f.id = p.invoice_id join children c on c.id = f.child_id ' +
      where +
      ' order by p.id'
  )
  .all(...(upToId ? [upToId] : []));

if (!payments.length) {
  console.log('No payments to delete.');
  process.exit(0);
}

console.log('Payments found:', payments.length);
for (const p of payments) {
  console.log(`  #${p.id}  ${p.month}  ${p.name}  ${p.amount} lei  ${p.category}/${p.method}  ${p.reason || ''}  (${p.marked_at})`);
}
const total = payments.reduce((s, p) => s + p.amount, 0);
console.log('Total to cancel:', total.toFixed(2), 'lei');

if (!yes) {
  console.log('\nDry run. Rerun with --da to delete.');
  process.exit(0);
}

// trace on disk: we delete nothing without a copy of the removed rows
const fs = require('fs');
const path = require('path');
const traceDir = path.join(path.dirname(DB_PATH), 'backups');
fs.mkdirSync(traceDir, { recursive: true });
const file = path.join(traceDir, `plati-sterse-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), payments }, null, 2));
console.log('Trace written to', file);

const remove = db.transaction((rows) => {
  const del = db.prepare('delete from payments where id = ?');
  for (const p of rows) del.run(p.id);
});
remove(payments);
console.log('Deleted:', payments.length, 'payments.');
const remaining = db.prepare('select count(*) c, coalesce(sum(amount), 0) s from payments').get();
console.log('Remaining in the database:', remaining.c, 'payments, total', remaining.s.toFixed(2), 'lei');
