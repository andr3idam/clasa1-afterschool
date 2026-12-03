'use strict';
/**
 * Raport de stare (doar citire), util pentru verificări după deploy.
 * Rulare: docker exec -e NODE_PATH=/app/node_modules -w /app clasa1 node /tmp/stare.js
 * Opțional: -e LUNA=2026-11 pentru detalii pe o lună.
 */
const { openDb } = require('/app/src/db');
const d = require('/app/src/data');
const { incarcaConfig } = require('/app/src/config');

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const cfg = incarcaConfig(process.env.CONFIG_PATH || '/app/config/config.json');

const luna = process.env.LUNA || null;
const ies = {
  copii: db.prepare('SELECT COUNT(*) AS c FROM copii').get().c,
  copii_activi: d.listaCopii(db).length,
  utilizatori: db.prepare('SELECT nume_utilizator, rol, stare, colector FROM utilizatori').all(),
  zile_notate: db.prepare('SELECT COUNT(*) AS c FROM zile').get().c,
  zile_calendar: db.prepare("SELECT COUNT(*) AS c FROM zile WHERE sursa = 'calendar'").get().c,
  zile_notate_manual: db.prepare("SELECT COUNT(*) AS c FROM zile WHERE sursa IS NULL OR sursa = 'manual'").get().c,
  randuri_prezenta: db.prepare('SELECT COUNT(*) AS c FROM prezenta').get().c,
  luni_inchise: db.prepare('SELECT luna FROM luni WHERE inchisa = 1').all().map((r) => r.luna),
  facturi: db.prepare('SELECT COUNT(*) AS c FROM facturi').get().c,
  plati: db.prepare('SELECT COUNT(*) AS c FROM plati').get().c,
  user_version: db.pragma('user_version')[0].user_version,
};

if (luna) {
  const st = d.stareLuna(db, cfg, luna, new Date());
  const calc = d.zileLuniiPentruCalcul(db, luna, new Date());
  ies.luna = {
    luna,
    inchisa: st.inchisa,
    zile_de_program: calc.incluse.length,
    zile_fara_notare: calc.nenotate.length,
    zile_libere_fara_program: calc.libere.map((z) => z.descriere || (z.weekend ? 'weekend' : 'liberă')),
    totaluri: st.totaluri,
    per_copil: st.randuri.map((r) => `${r.nume}: ${r.zilePrezente} zile, ${r.portii} porții, ${r.total} lei`),
  };
}

console.log(JSON.stringify(ies, null, 1));
