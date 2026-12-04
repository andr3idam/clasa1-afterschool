'use strict';
// Șterge prezența și comenzile de masă introduse (tabela `prezenta`) și meniurile notate pe zile.
// Face întâi o copie de siguranță a bazei de date. Rulează în container:
//   cat scripts/goleste-prezenta.js | docker exec -i -w /app clasa1 node -
const RAD = process.env.RAD || '/app/src';
const { openDb } = require(RAD + '/db');
const { incarcaConfig } = require(RAD + '/config');
const DB = process.env.DB || '/app/data/clasa1.db';
const CONFIG = process.env.CONFIG || '/app/config/config.json';
const DIR_COPII = process.env.DIR_COPII || '/app/data/backups';

(async () => {
  const db = openDb(DB);

  const marca = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const copie = `${DIR_COPII}/inainte-stergere-prezenta-${marca}.db`;
  await db.backup(copie);
  console.log('copie de siguranță:', copie);

  const inainte = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(comanda),0) m FROM prezenta').get();
  const meniuri = db.prepare("SELECT COUNT(*) c FROM zile WHERE meniu IS NOT NULL AND meniu <> ''").get().c;
  const facturiInainte = db.prepare('SELECT COUNT(*) c FROM facturi').get().c;
  console.log('inainte: prezente =', inainte.c, '(comenzi masă =', inainte.m + ')', 'meniuri =', meniuri);

  db.transaction(() => {
    db.prepare('DELETE FROM prezenta').run();
    db.prepare('UPDATE zile SET meniu = NULL').run();
  })();

  const dupa = db.prepare('SELECT COUNT(*) c FROM prezenta').get().c;
  console.log('după: prezente =', dupa, 'meniuri =', db.prepare("SELECT COUNT(*) c FROM zile WHERE meniu IS NOT NULL AND meniu <> ''").get().c);
  console.log('păstrate: plăți =', db.prepare('SELECT COUNT(*) c FROM plati').get().c,
    ', facturi =', db.prepare('SELECT COUNT(*) c FROM facturi').get().c, '(erau', facturiInainte + ')',
    ', copii =', db.prepare('SELECT COUNT(*) c FROM copii').get().c);

  // ce vor vedea ecranele pentru lunile încă deschise
  const cfg = incarcaConfig(CONFIG);
  const d = require(RAD + '/data');
  for (const luna of ['2026-12', '2027-01']) {
    const s = d.stareLuna(db, cfg, luna, new Date());
    console.log(luna, 'închisă:', s.inchisa, '| total învățătoare:', s.totaluri.totalInvatatoare.toFixed(2),
      '| masă:', s.totaluri.totalMasa.toFixed(2), '| zile fără notare:', s.zileNenotate.length);
  }
})();
