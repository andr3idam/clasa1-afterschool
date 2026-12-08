'use strict';
// Deletes the attendance and meal orders entered (table `attendance`) and the menus recorded on days.
// First makes a safety copy of the database. Run in the container:
//   cat scripts/clear-attendance.js | docker exec -i -w /app clasa1 node -
const SRC_ROOT = process.env.RAD || '/app/src';
const { openDb } = require(SRC_ROOT + '/db');
const { loadConfig } = require(SRC_ROOT + '/config');
const DB = process.env.DB || '/app/data/clasa1.db';
const CONFIG = process.env.CONFIG || '/app/config/config.json';
const BACKUP_DIR = process.env.DIR_COPII || '/app/data/backups';

(async () => {
  const db = openDb(DB);

  const brand = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupFile = `${BACKUP_DIR}/inainte-stergere-prezenta-${brand}.db`;
  await db.backup(backupFile);
  console.log('safety copy:', backupFile);

  const before = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(meal_order),0) m FROM attendance').get();
  const menus = db.prepare("SELECT COUNT(*) c FROM days WHERE menu IS NOT NULL AND menu <> ''").get().c;
  const invoicesBefore = db.prepare('SELECT COUNT(*) c FROM invoices').get().c;
  console.log('before: attendance =', before.c, '(meal orders =', before.m + ')', 'menus =', menus);

  db.transaction(() => {
    db.prepare('DELETE FROM attendance').run();
    db.prepare('UPDATE days SET menu = NULL').run();
  })();

  const after = db.prepare('SELECT COUNT(*) c FROM attendance').get().c;
  console.log(
    'after: attendance =',
    after,
    'menus =',
    db.prepare("SELECT COUNT(*) c FROM days WHERE menu IS NOT NULL AND menu <> ''").get().c
  );
  console.log(
    'kept: payments =',
    db.prepare('SELECT COUNT(*) c FROM payments').get().c,
    ', invoices =',
    db.prepare('SELECT COUNT(*) c FROM invoices').get().c,
    '(were',
    invoicesBefore + ')',
    ', children =',
    db.prepare('SELECT COUNT(*) c FROM children').get().c
  );

  // what the screens will show for the months still open
  const cfg = loadConfig(CONFIG);
  const d = require(SRC_ROOT + '/data');
  for (const month of ['2026-12', '2027-01']) {
    const s = d.monthState(db, cfg, month, new Date());
    console.log(
      month,
      'closed:',
      s.closed,
      '| teacher total:',
      s.totals.teacherTotal.toFixed(2),
      '| meals:',
      s.totals.mealTotal.toFixed(2),
      '| unrecorded days:',
      s.unrecordedDays.length
    );
  }
})();
