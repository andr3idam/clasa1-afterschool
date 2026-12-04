'use strict';

const Database = require('better-sqlite3');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS copii(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nume TEXT NOT NULL,
  activ INTEGER NOT NULL DEFAULT 1,
  creat_la TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS utilizatori(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nume_utilizator TEXT NOT NULL UNIQUE COLLATE NOCASE,
  parola_hash TEXT NOT NULL,
  nume TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'parinte',
  copil_id INTEGER REFERENCES copii(id),
  colector INTEGER NOT NULL DEFAULT 0,
  stare TEXT NOT NULL DEFAULT 'activ',
  parola_temporara INTEGER NOT NULL DEFAULT 0,
  sesiune_ver INTEGER NOT NULL DEFAULT 0,
  creat_la TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_utilizatori_copil ON utilizatori(copil_id);

CREATE TABLE IF NOT EXISTS zile(
  data TEXT PRIMARY KEY,
  scoala INTEGER NOT NULL DEFAULT 1,
  meniu TEXT,
  descriere TEXT,
  sursa TEXT,
  notat_de INTEGER,
  notat_la TEXT
);

CREATE TABLE IF NOT EXISTS prezenta(
  copil_id INTEGER NOT NULL REFERENCES copii(id),
  data TEXT NOT NULL,
  prezent INTEGER NOT NULL DEFAULT 1,
  comanda INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(copil_id, data)
);
CREATE INDEX IF NOT EXISTS idx_prezenta_data ON prezenta(data);

CREATE TABLE IF NOT EXISTS luni(
  luna TEXT PRIMARY KEY,
  inchisa INTEGER NOT NULL DEFAULT 0,
  inchisa_la TEXT,
  inchisa_de INTEGER
);

CREATE TABLE IF NOT EXISTS facturi(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  luna TEXT NOT NULL,
  copil_id INTEGER NOT NULL REFERENCES copii(id),
  zile_prezente INTEGER NOT NULL,
  portii INTEGER NOT NULL,
  total_afterschool REAL NOT NULL,
  total_mancare REAL NOT NULL,
  total REAL NOT NULL,
  generata_la TEXT NOT NULL,
  provizoriu INTEGER NOT NULL DEFAULT 0,
  lectii_engleza INTEGER NOT NULL DEFAULT 0,
  total_engleza REAL NOT NULL DEFAULT 0,
  UNIQUE(luna, copil_id)
);
CREATE INDEX IF NOT EXISTS idx_facturi_luna ON facturi(luna);

CREATE TABLE IF NOT EXISTS plati(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  factura_id INTEGER NOT NULL REFERENCES facturi(id),
  suma REAL NOT NULL,
  metoda TEXT NOT NULL,
  categorie TEXT NOT NULL DEFAULT 'invatatoare',
  motiv TEXT,
  marcat_de INTEGER REFERENCES utilizatori(id),
  -- numele celui care a marcat, păstrat după ștergerea contului (istoricul plăților nu se pierde)
  marcat_de_nume TEXT,
  marcata_la TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plati_factura ON plati(factura_id);
`;

/**
 * Migrări peste schema existentă, idempotente, la fiecare deschidere.
 * v1 → v2: `email` devine `nume_utilizator` (fără email; login pe nume de familie).
 * v2 → v3: plățile capătă `categorie` ('invatatoare' = afterschool, 'masa' = catering).
 * v3 → v4: zilele capătă `descriere` și `sursa` ('calendar' = zi din calendarul școlar, blocată).
 * v4 → v5: facturile capătă `provizoriu` (1 = se recalculează zilnic, se poate plăti pe ea).
 * v6 → v7: facturile capătă `lectii_engleza` + `total_engleza` (incluse deja în `total_afterschool`).
 * v5 → v6: utilizatorii capătă `sesiune_ver` (crește → toate sesiunile vechi ale contului cad).
 */
function migreaza(db) {
  const coloane = db.pragma('table_info(utilizatori)').map((c) => c.name);
  if (coloane.includes('email') && !coloane.includes('nume_utilizator')) {
    db.exec('ALTER TABLE utilizatori RENAME COLUMN email TO nume_utilizator');
  }
  if (db.pragma('table_info(utilizatori)').some((c) => c.name === 'nume_utilizator')) {
    // utilizatorii de tip "nume@domeniu" rămân doar cu partea dinaintea @
    db.prepare(
      "UPDATE utilizatori SET nume_utilizator = substr(nume_utilizator, 1, instr(nume_utilizator, '@') - 1) WHERE instr(nume_utilizator, '@') > 1"
    ).run();
  }
  const areTabel = (nume) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(nume);
  if (areTabel('plati') && !db.pragma('table_info(plati)').some((c) => c.name === 'categorie')) {
    db.exec("ALTER TABLE plati ADD COLUMN categorie TEXT NOT NULL DEFAULT 'invatatoare'");
  }
  const coloaneZile = areTabel('zile') ? db.pragma('table_info(zile)').map((c) => c.name) : null;
  if (coloaneZile && !coloaneZile.includes('descriere')) db.exec('ALTER TABLE zile ADD COLUMN descriere TEXT');
  if (coloaneZile && !coloaneZile.includes('sursa')) db.exec('ALTER TABLE zile ADD COLUMN sursa TEXT');
  if (areTabel('facturi') && !db.pragma('table_info(facturi)').some((c) => c.name === 'provizoriu')) {
    db.exec('ALTER TABLE facturi ADD COLUMN provizoriu INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.pragma('table_info(utilizatori)').some((c) => c.name === 'sesiune_ver')) {
    db.exec('ALTER TABLE utilizatori ADD COLUMN sesiune_ver INTEGER NOT NULL DEFAULT 0');
  }
  const colFacturi = areTabel('facturi') ? db.pragma('table_info(facturi)').map((c) => c.name) : [];
  if (colFacturi.length && !colFacturi.includes('lectii_engleza')) {
    db.exec('ALTER TABLE facturi ADD COLUMN lectii_engleza INTEGER NOT NULL DEFAULT 0');
  }
  if (colFacturi.length && !colFacturi.includes('total_engleza')) {
    db.exec('ALTER TABLE facturi ADD COLUMN total_engleza REAL NOT NULL DEFAULT 0');
  }
  // v7 → v8: plățile păstrează numele autorului, ca ștergerea unui cont să nu lase istoricul fără „cine"
  if (areTabel('plati') && !db.pragma('table_info(plati)').some((c) => c.name === 'marcat_de_nume')) {
    db.exec('ALTER TABLE plati ADD COLUMN marcat_de_nume TEXT');
  }
  if (areTabel('plati')) {
    db.exec(`UPDATE plati SET marcat_de_nume = (SELECT nume FROM utilizatori WHERE id = plati.marcat_de)
             WHERE marcat_de_nume IS NULL AND marcat_de IS NOT NULL`);
  }
  db.pragma('user_version = 8');
}

function openDb(file = ':memory:') {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  migreaza(db);
  return db;
}

module.exports = { openDb, migreaza, SCHEMA };
