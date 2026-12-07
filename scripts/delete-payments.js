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
const yes = process.argv.includes('--da');
const i = process.argv.indexOf('--pana-la');
const upToId = i > -1 ? Number(process.argv[i + 1]) : null;

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

const where = upToId ? 'where id <= ?' : '';
const payments = db.prepare('select p.id, p.invoice_id, p.amount, p.category, p.method, p.reason, p.marked_by, p.marked_at, c.name, f.month from payments p join invoices f on f.id = p.invoice_id join children c on c.id = f.child_id ' + where + ' order by p.id').all(...(upToId ? [upToId] : []));

if (!payments.length) {
  console.log('Nu există plăți de șters.');
  process.exit(0);
}

console.log('Plăți găsite:', payments.length);
for (const p of payments) {
  console.log(`  #${p.id}  ${p.month}  ${p.name}  ${p.amount} lei  ${p.category}/${p.method}  ${p.reason || ''}  (${p.marked_at})`);
}
const total = payments.reduce((s, p) => s + p.amount, 0);
console.log('Total de anulat:', total.toFixed(2), 'lei');

if (!yes) {
  console.log('\nProba uscată. Rerulează cu --da ca să ștergi.');
  process.exit(0);
}

// urmă pe disc: nu ștergem nimic fără o copie a rândurilor scoase
const fs = require('fs');
const path = require('path');
const traceDir = path.join(path.dirname(DB_PATH), 'backups');
fs.mkdirSync(traceDir, { recursive: true });
const file = path.join(traceDir, `plati-sterse-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), payments }, null, 2));
console.log('Urmă scrisă în', file);

const remove = db.transaction((rows) => {
  const del = db.prepare('delete from payments where id = ?');
  for (const p of rows) del.run(p.id);
});
remove(payments);
console.log('Șterse:', payments.length, 'plăți.');
const remaining = db.prepare('select count(*) c, coalesce(sum(amount), 0) s from payments').get();
console.log('Rămase în bază:', remaining.c, 'plăți, total', remaining.s.toFixed(2), 'lei');
