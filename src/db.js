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
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  parola_hash TEXT NOT NULL,
  nume TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'parinte',
  copil_id INTEGER REFERENCES copii(id),
  colector INTEGER NOT NULL DEFAULT 0,
  stare TEXT NOT NULL DEFAULT 'activ',
  parola_temporara INTEGER NOT NULL DEFAULT 0,
  creat_la TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_utilizatori_copil ON utilizatori(copil_id);

CREATE TABLE IF NOT EXISTS zile(
  data TEXT PRIMARY KEY,
  scoala INTEGER NOT NULL DEFAULT 1,
  meniu TEXT,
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
  UNIQUE(luna, copil_id)
);
CREATE INDEX IF NOT EXISTS idx_facturi_luna ON facturi(luna);

CREATE TABLE IF NOT EXISTS plati(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  factura_id INTEGER NOT NULL REFERENCES facturi(id),
  suma REAL NOT NULL,
  metoda TEXT NOT NULL,
  motiv TEXT,
  marcat_de INTEGER REFERENCES utilizatori(id),
  marcata_la TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plati_factura ON plati(factura_id);
`;

function openDb(file = ':memory:') {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  db.pragma('user_version = 1');
  return db;
}

module.exports = { openDb, SCHEMA };
