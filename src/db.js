'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Current schema (v9): English table and column names. Used directly for fresh databases.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS children(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'parent',
  child_id INTEGER REFERENCES children(id),
  collector INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'active',
  temporary_password INTEGER NOT NULL DEFAULT 0,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_child ON users(child_id);

CREATE TABLE IF NOT EXISTS days(
  date TEXT PRIMARY KEY,
  school INTEGER NOT NULL DEFAULT 1,
  menu TEXT,
  description TEXT,
  source TEXT,
  recorded_by INTEGER,
  recorded_at TEXT
);

CREATE TABLE IF NOT EXISTS attendance(
  child_id INTEGER NOT NULL REFERENCES children(id),
  date TEXT NOT NULL,
  present INTEGER NOT NULL DEFAULT 1,
  meal_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(child_id, date)
);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);

CREATE TABLE IF NOT EXISTS months(
  month TEXT PRIMARY KEY,
  closed INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT,
  closed_by INTEGER
);

CREATE TABLE IF NOT EXISTS invoices(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL,
  child_id INTEGER NOT NULL REFERENCES children(id),
  days_present INTEGER NOT NULL,
  portions INTEGER NOT NULL,
  total_afterschool REAL NOT NULL,
  total_food REAL NOT NULL,
  total REAL NOT NULL,
  generated_at TEXT NOT NULL,
  provisional INTEGER NOT NULL DEFAULT 0,
  english_lessons INTEGER NOT NULL DEFAULT 0,
  total_english REAL NOT NULL DEFAULT 0,
  UNIQUE(month, child_id)
);
CREATE INDEX IF NOT EXISTS idx_invoices_month ON invoices(month);

CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'teacher',
  reason TEXT,
  marked_by INTEGER REFERENCES users(id),
  -- name of whoever recorded it, kept after the account is deleted (payment history keeps its "who")
  marked_by_name TEXT,
  marked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
`;

// Legacy schema (v1..v8, Romanian names). Only used to complete old databases before the v9
// rename: the old migrations below reference these names.
const LEGACY_SCHEMA = `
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
  marcat_de_nume TEXT,
  marcata_la TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plati_factura ON plati(factura_id);
`;

const LEGACY_TABLES = ['copii', 'utilizatori', 'zile', 'prezenta', 'luni', 'facturi', 'plati'];

function hasTable(db, name) {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function hasColumn(db, table, column) {
  return db.pragma(`table_info(${table})`).some((c) => c.name === column);
}

/**
 * Migrations v1..v8 over the legacy (Romanian-named) schema, idempotent.
 * v1 → v2: `email` becomes `nume_utilizator` (no email; login by family name).
 * v2 → v3: payments get `categorie` ('invatatoare' = afterschool, 'masa' = catering).
 * v3 → v4: days get `descriere` and `sursa` ('calendar' = school-calendar day, locked).
 * v4 → v5: invoices get `provizoriu` (1 = recalculated daily, can be paid on).
 * v5 → v6: users get `sesiune_ver` (incremented → all the account's old sessions die).
 * v6 → v7: invoices get `lectii_engleza` + `total_engleza` (already included in `total_afterschool`).
 * v7 → v8: payments get `marcat_de_nume`.
 */
function migrateLegacy(db) {
  const columns = db.pragma('table_info(utilizatori)').map((c) => c.name);
  if (columns.includes('email') && !columns.includes('nume_utilizator')) {
    db.exec('ALTER TABLE utilizatori RENAME COLUMN email TO nume_utilizator');
  }
  if (hasColumn(db, 'utilizatori', 'nume_utilizator')) {
    // "name@domain" usernames keep only the part before the @
    db.prepare(
      "UPDATE utilizatori SET nume_utilizator = substr(nume_utilizator, 1, instr(nume_utilizator, '@') - 1) WHERE instr(nume_utilizator, '@') > 1"
    ).run();
  }
  if (hasTable(db, 'plati') && !hasColumn(db, 'plati', 'categorie')) {
    db.exec("ALTER TABLE plati ADD COLUMN categorie TEXT NOT NULL DEFAULT 'invatatoare'");
  }
  const dayColumns = hasTable(db, 'zile') ? db.pragma('table_info(zile)').map((c) => c.name) : null;
  if (dayColumns && !dayColumns.includes('descriere')) db.exec('ALTER TABLE zile ADD COLUMN descriere TEXT');
  if (dayColumns && !dayColumns.includes('sursa')) db.exec('ALTER TABLE zile ADD COLUMN sursa TEXT');
  if (hasTable(db, 'facturi') && !hasColumn(db, 'facturi', 'provizoriu')) {
    db.exec('ALTER TABLE facturi ADD COLUMN provizoriu INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'utilizatori', 'sesiune_ver')) {
    db.exec('ALTER TABLE utilizatori ADD COLUMN sesiune_ver INTEGER NOT NULL DEFAULT 0');
  }
  const invoiceColumns = hasTable(db, 'facturi') ? db.pragma('table_info(facturi)').map((c) => c.name) : [];
  if (invoiceColumns.length && !invoiceColumns.includes('lectii_engleza')) {
    db.exec('ALTER TABLE facturi ADD COLUMN lectii_engleza INTEGER NOT NULL DEFAULT 0');
  }
  if (invoiceColumns.length && !invoiceColumns.includes('total_engleza')) {
    db.exec('ALTER TABLE facturi ADD COLUMN total_engleza REAL NOT NULL DEFAULT 0');
  }
  if (hasTable(db, 'plati') && !hasColumn(db, 'plati', 'marcat_de_nume')) {
    db.exec('ALTER TABLE plati ADD COLUMN marcat_de_nume TEXT');
  }
  if (hasTable(db, 'plati')) {
    db.exec(`UPDATE plati SET marcat_de_nume = (SELECT nume FROM utilizatori WHERE id = plati.marcat_de)
             WHERE marcat_de_nume IS NULL AND marcat_de IS NOT NULL`);
  }
  db.pragma('user_version = 8');
}

const TABLE_RENAMES = [
  ['copii', 'children'],
  ['utilizatori', 'users'],
  ['zile', 'days'],
  ['prezenta', 'attendance'],
  ['luni', 'months'],
  ['facturi', 'invoices'],
  ['plati', 'payments'],
];

// [new table, old column, new column]
const COLUMN_RENAMES = [
  ['children', 'nume', 'name'],
  ['children', 'activ', 'active'],
  ['children', 'creat_la', 'created_at'],
  ['users', 'nume_utilizator', 'username'],
  ['users', 'parola_hash', 'password_hash'],
  ['users', 'nume', 'name'],
  ['users', 'rol', 'role'],
  ['users', 'copil_id', 'child_id'],
  ['users', 'colector', 'collector'],
  ['users', 'stare', 'state'],
  ['users', 'parola_temporara', 'temporary_password'],
  ['users', 'sesiune_ver', 'session_version'],
  ['users', 'creat_la', 'created_at'],
  ['days', 'data', 'date'],
  ['days', 'scoala', 'school'],
  ['days', 'meniu', 'menu'],
  ['days', 'descriere', 'description'],
  ['days', 'sursa', 'source'],
  ['days', 'notat_de', 'recorded_by'],
  ['days', 'notat_la', 'recorded_at'],
  ['attendance', 'copil_id', 'child_id'],
  ['attendance', 'data', 'date'],
  ['attendance', 'prezent', 'present'],
  ['attendance', 'comanda', 'meal_order'],
  ['months', 'luna', 'month'],
  ['months', 'inchisa', 'closed'],
  ['months', 'inchisa_la', 'closed_at'],
  ['months', 'inchisa_de', 'closed_by'],
  ['invoices', 'luna', 'month'],
  ['invoices', 'copil_id', 'child_id'],
  ['invoices', 'zile_prezente', 'days_present'],
  ['invoices', 'portii', 'portions'],
  ['invoices', 'total_mancare', 'total_food'],
  ['invoices', 'generata_la', 'generated_at'],
  ['invoices', 'provizoriu', 'provisional'],
  ['invoices', 'lectii_engleza', 'english_lessons'],
  ['invoices', 'total_engleza', 'total_english'],
  ['payments', 'factura_id', 'invoice_id'],
  ['payments', 'suma', 'amount'],
  ['payments', 'metoda', 'method'],
  ['payments', 'categorie', 'category'],
  ['payments', 'motiv', 'reason'],
  ['payments', 'marcat_de', 'marked_by'],
  ['payments', 'marcat_de_nume', 'marked_by_name'],
  ['payments', 'marcata_la', 'marked_at'],
];

// [table, column, old value, new value]
const VALUE_RENAMES = [
  ['users', 'role', 'invatatoare', 'teacher'],
  ['users', 'role', 'parinte', 'parent'],
  ['users', 'state', 'activ', 'active'],
  ['users', 'state', 'in_asteptare', 'pending'],
  ['users', 'state', 'dezactivat', 'disabled'],
  ['payments', 'category', 'invatatoare', 'teacher'],
  ['payments', 'category', 'masa', 'meal'],
];

const OLD_INDEXES = ['idx_utilizatori_copil', 'idx_prezenta_data', 'idx_facturi_luna', 'idx_plati_factura'];

/**
 * v8 → v9: tables, columns, indexes and stored values get English names.
 * ALTER ... RENAME keeps foreign keys and the UNIQUE/PRIMARY KEY constraints consistent.
 * Idempotent (each step is skipped when already done) and atomic (one transaction).
 * Note: ALTER cannot change column DEFAULTs, so a migrated database still carries the old
 * defaults ('parinte', 'activ', 'invatatoare') on users.role, users.state and payments.category;
 * the application always passes these values explicitly.
 */
function renameToEnglish(db) {
  const run = db.transaction(() => {
    const violationsBefore = db.pragma('foreign_key_check').length;
    for (const [from, to] of TABLE_RENAMES) {
      if (hasTable(db, from) && !hasTable(db, to)) db.exec(`ALTER TABLE ${from} RENAME TO ${to}`);
    }
    for (const [table, from, to] of COLUMN_RENAMES) {
      if (hasTable(db, table) && hasColumn(db, table, from) && !hasColumn(db, table, to)) {
        db.exec(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`);
      }
    }
    for (const [table, column, from, to] of VALUE_RENAMES) {
      if (hasTable(db, table) && hasColumn(db, table, column)) {
        db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
      }
    }
    for (const name of OLD_INDEXES) db.exec(`DROP INDEX IF EXISTS ${name}`);
    const indexes = [
      ['idx_users_child', 'users', 'child_id'],
      ['idx_attendance_date', 'attendance', 'date'],
      ['idx_invoices_month', 'invoices', 'month'],
      ['idx_payments_invoice', 'payments', 'invoice_id'],
    ];
    for (const [name, table, column] of indexes) {
      if (hasTable(db, table) && hasColumn(db, table, column)) {
        db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}(${column})`);
      }
    }
    if (db.pragma('foreign_key_check').length !== violationsBefore) {
      throw new Error('migration v9: foreign key check failed, rolled back');
    }
    db.pragma('user_version = 9');
  });
  run();
}

/** Brings any database (legacy v1..v8 or current) to the current schema version. Idempotent. */
function migrate(db) {
  if (LEGACY_TABLES.some((t) => hasTable(db, t))) {
    migrateLegacy(db);
    renameToEnglish(db);
  } else {
    db.pragma('user_version = 9');
  }
}

/** Copies a file database next to itself before the v9 rename, so production can be rolled back. */
function backupBeforeRename(db) {
  if (!db.name || db.name === ':memory:' || !fs.existsSync(db.name)) return;
  db.pragma('wal_checkpoint(TRUNCATE)');
  const dir = path.join(path.dirname(db.name), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(db.name, path.join(dir, `pre-v9-${stamp}.db`));
}

function openDb(file = ':memory:') {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  if (LEGACY_TABLES.some((t) => hasTable(db, t))) {
    backupBeforeRename(db);
    db.exec(LEGACY_SCHEMA); // creates any legacy table an old database is still missing
  } else {
    db.exec(SCHEMA);
  }
  migrate(db);
  return db;
}

module.exports = { openDb, migrate, SCHEMA, LEGACY_SCHEMA };
