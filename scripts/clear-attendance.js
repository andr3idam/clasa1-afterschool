'use strict';
// Șterge prezența și comenzile de masă introduse (tabela `prezenta`) și meniurile notate pe zile.
// Face întâi o copie de siguranță a bazei de date. Rulează în container:
//   cat scripts/goleste-prezenta.js | docker exec -i -w /app clasa1 node -
const SRC_ROOT = process.env.SRC_ROOT || '/app/src';
const { openDb } = require(SRC_ROOT + '/db');
const { loadConfig } = require(SRC_ROOT + '/config');
const DB = process.env.DB || '/app/data/clasa1.db';
const CONFIG = process.env.CONFIG || '/app/config/config.json';
const BACKUP_DIR = process.env.BACKUP_DIR || '/app/data/backups';

(async () => {
  const db = openDb(DB);

  const brand = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupFile = `${BACKUP_DIR}/inainte-stergere-prezenta-${brand}.db`;
  await db.backup(backupFile);
  console.log('copie de siguranță:', backupFile);

  const before = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(meal_order),0) m FROM attendance').get();
  const menus = db.prepare("SELECT COUNT(*) c FROM days WHERE menu IS NOT NULL AND menu <> ''").get().c;
  const invoicesBefore = db.prepare('SELECT COUNT(*) c FROM invoices').get().c;
  console.log('inainte: prezente =', before.c, '(comenzi masă =', before.m + ')', 'meniuri =', menus);

  db.transaction(() => {
    db.prepare('DELETE FROM attendance').run();
    db.prepare('UPDATE days SET menu = NULL').run();
  })();

  const after = db.prepare('SELECT COUNT(*) c FROM attendance').get().c;
  console.log('după: prezente =', after, 'meniuri =', db.prepare("SELECT COUNT(*) c FROM days WHERE menu IS NOT NULL AND menu <> ''").get().c);
  console.log('păstrate: plăți =', db.prepare('SELECT COUNT(*) c FROM payments').get().c,
    ', facturi =', db.prepare('SELECT COUNT(*) c FROM invoices').get().c, '(erau', invoicesBefore + ')',
    ', copii =', db.prepare('SELECT COUNT(*) c FROM children').get().c);

  // ce vor vedea ecranele pentru lunile încă deschise
  const cfg = loadConfig(CONFIG);
  const d = require(SRC_ROOT + '/data');
  for (const month of ['2026-12', '2027-01']) {
    const s = d.monthState(db, cfg, month, new Date());
    console.log(month, 'închisă:', s.closed, '| total învățătoare:', s.totals.teacherTotal.toFixed(2),
      '| masă:', s.totals.mealTotal.toFixed(2), '| zile fără notare:', s.unrecordedDays.length);
  }
})();
