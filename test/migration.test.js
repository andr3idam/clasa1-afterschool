'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { openDb, migrate } = require('../src/db');

// Fixture: the schema exactly as it was in v8 (Romanian names). Do not "translate" it:
// it stands for the production database that has to be migrated.
const OLD_SCHEMA_V8 = `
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

const TABLES = ['children', 'users', 'days', 'attendance', 'months', 'invoices', 'payments'];
const OLD_TABLES = ['copii', 'utilizatori', 'zile', 'prezenta', 'luni', 'facturi', 'plati'];

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-mig-'));
  return { dir, file: path.join(dir, 'clasa1.db') };
}

function buildV8(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(OLD_SCHEMA_V8);
  db.pragma('user_version = 8');
  const now = '2026-12-01T10:00:00.000Z';
  db.prepare('INSERT INTO copii(nume, activ, creat_la) VALUES(?,?,?)').run('Popescu Ana', 1, now);
  db.prepare('INSERT INTO copii(nume, activ, creat_la) VALUES(?,?,?)').run('Ionescu Mihai', 0, now);
  const u = db.prepare(
    `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, colector, stare, parola_temporara, sesiune_ver, creat_la)
     VALUES(?,?,?,?,?,?,?,?,?,?)`
  );
  u.run('invatatoare', 'h1', 'Învățătoarea', 'invatatoare', null, 0, 'activ', 0, 2, now);
  u.run('popescu', 'h2', 'Mama Ana', 'parinte', 1, 1, 'activ', 0, 0, now);
  u.run('ionescu', 'h3', 'Tata Mihai', 'parinte', 2, 0, 'in_asteptare', 1, 0, now);
  u.run('vlad', 'h4', 'Vlad', 'parinte', 2, 0, 'dezactivat', 0, 1, now);
  db.prepare('INSERT INTO zile(data, scoala, meniu, descriere, sursa, notat_de, notat_la) VALUES(?,?,?,?,?,?,?)').run(
    '2026-12-01',
    0,
    null,
    'Ziua Națională',
    'calendar',
    null,
    null
  );
  db.prepare('INSERT INTO zile(data, scoala, meniu, descriere, sursa, notat_de, notat_la) VALUES(?,?,?,?,?,?,?)').run(
    '2026-12-02',
    1,
    'supă',
    null,
    'manual',
    1,
    now
  );
  const p = db.prepare('INSERT INTO prezenta(copil_id, data, prezent, comanda) VALUES(?,?,?,?)');
  p.run(1, '2026-12-02', 1, 1);
  p.run(1, '2026-12-03', 0, 0);
  p.run(2, '2026-12-02', 1, 0);
  db.prepare('INSERT INTO luni(luna, inchisa, inchisa_la, inchisa_de) VALUES(?,?,?,?)').run('2026-11', 1, now, 1);
  db.prepare('INSERT INTO luni(luna, inchisa) VALUES(?,0)').run('2026-12');
  const f = db.prepare(
    `INSERT INTO facturi(luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la, provizoriu, lectii_engleza, total_engleza)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`
  );
  f.run('2026-11', 1, 10, 8, 320, 160, 480, now, 0, 2, 40);
  f.run('2026-12', 1, 1, 1, 50, 20, 70, now, 1, 1, 20);
  const pl = db.prepare(
    `INSERT INTO plati(factura_id, suma, metoda, categorie, motiv, marcat_de, marcat_de_nume, marcata_la)
     VALUES(?,?,?,?,?,?,?,?)`
  );
  pl.run(1, 320, 'cash', 'invatatoare', null, 1, 'Învățătoarea', now);
  pl.run(1, 160, 'transfer', 'masa', null, 2, 'Mama Ana', now);
  pl.run(1, -20, 'cash', 'invatatoare', 'am greșit suma', 1, 'Învățătoarea', now);
  pl.run(2, 10, 'cash', 'invatatoare', null, null, 'Cont șters', now);
  db.close();
}

function dump(db) {
  const out = {};
  for (const t of TABLES) out[t] = db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all();
  return out;
}

test('v8 -> v9: data is preserved with English names, FKs intact, the second open does nothing', () => {
  const { dir, file } = tmpFile();
  try {
    buildV8(file);
    const db = openDb(file);
    assert.strictEqual(db.pragma('user_version', { simple: true }), 9);
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    for (const t of TABLES) assert.ok(names.includes(t), t);
    for (const t of OLD_TABLES) assert.ok(!names.includes(t), 'tabel vechi rămas: ' + t);
    assert.deepStrictEqual(db.pragma('foreign_key_check'), []);

    assert.deepStrictEqual(db.prepare('SELECT id, name, active FROM children ORDER BY id').all(), [
      { id: 1, name: 'Popescu Ana', active: 1 },
      { id: 2, name: 'Ionescu Mihai', active: 0 },
    ]);
    const users = db
      .prepare('SELECT username, role, child_id, collector, state, temporary_password, session_version FROM users ORDER BY id')
      .all();
    assert.deepStrictEqual(users, [
      {
        username: 'invatatoare',
        role: 'teacher',
        child_id: null,
        collector: 0,
        state: 'active',
        temporary_password: 0,
        session_version: 2,
      },
      { username: 'popescu', role: 'parent', child_id: 1, collector: 1, state: 'active', temporary_password: 0, session_version: 0 },
      { username: 'ionescu', role: 'parent', child_id: 2, collector: 0, state: 'pending', temporary_password: 1, session_version: 0 },
      { username: 'vlad', role: 'parent', child_id: 2, collector: 0, state: 'disabled', temporary_password: 0, session_version: 1 },
    ]);
    assert.strictEqual(db.prepare('SELECT password_hash FROM users WHERE username = ?').get('popescu').password_hash, 'h2');
    assert.deepStrictEqual(db.prepare('SELECT date, school, menu, description, source, recorded_by FROM days ORDER BY date').all(), [
      { date: '2026-12-01', school: 0, menu: null, description: 'Ziua Națională', source: 'calendar', recorded_by: null },
      { date: '2026-12-02', school: 1, menu: 'supă', description: null, source: 'manual', recorded_by: 1 },
    ]);
    assert.deepStrictEqual(db.prepare('SELECT child_id, date, present, meal_order FROM attendance ORDER BY child_id, date').all(), [
      { child_id: 1, date: '2026-12-02', present: 1, meal_order: 1 },
      { child_id: 1, date: '2026-12-03', present: 0, meal_order: 0 },
      { child_id: 2, date: '2026-12-02', present: 1, meal_order: 0 },
    ]);
    assert.deepStrictEqual(db.prepare('SELECT month, closed, closed_by FROM months ORDER BY month').all(), [
      { month: '2026-11', closed: 1, closed_by: 1 },
      { month: '2026-12', closed: 0, closed_by: null },
    ]);
    const inv = db.prepare('SELECT * FROM invoices ORDER BY id').all();
    assert.strictEqual(inv.length, 2);
    assert.deepStrictEqual(
      {
        m: inv[0].month,
        c: inv[0].child_id,
        d: inv[0].days_present,
        p: inv[0].portions,
        ta: inv[0].total_afterschool,
        tf: inv[0].total_food,
        t: inv[0].total,
        prov: inv[0].provisional,
        el: inv[0].english_lessons,
        te: inv[0].total_english,
      },
      { m: '2026-11', c: 1, d: 10, p: 8, ta: 320, tf: 160, t: 480, prov: 0, el: 2, te: 40 }
    );
    assert.strictEqual(inv[1].provisional, 1);
    const pays = db
      .prepare('SELECT invoice_id, amount, method, category, reason, marked_by, marked_by_name FROM payments ORDER BY id')
      .all();
    assert.deepStrictEqual(pays, [
      { invoice_id: 1, amount: 320, method: 'cash', category: 'teacher', reason: null, marked_by: 1, marked_by_name: 'Învățătoarea' },
      { invoice_id: 1, amount: 160, method: 'transfer', category: 'meal', reason: null, marked_by: 2, marked_by_name: 'Mama Ana' },
      {
        invoice_id: 1,
        amount: -20,
        method: 'cash',
        category: 'teacher',
        reason: 'am greșit suma',
        marked_by: 1,
        marked_by_name: 'Învățătoarea',
      },
      { invoice_id: 2, amount: 10, method: 'cash', category: 'teacher', reason: null, marked_by: null, marked_by_name: 'Cont șters' },
    ]);

    // indexes renamed, constraints still enforced
    const idx = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    assert.deepStrictEqual(idx, ['idx_attendance_date', 'idx_invoices_month', 'idx_payments_invoice', 'idx_users_child']);
    assert.throws(
      () => db.prepare("INSERT INTO payments(invoice_id, amount, method, marked_at) VALUES(99, 1, 'cash', 'x')").run(),
      /FOREIGN KEY/
    );
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO invoices(month, child_id, days_present, portions, total_afterschool, total_food, total, generated_at) VALUES('2026-11', 1, 0, 0, 0, 0, 0, 'x')"
          )
          .run(),
      /UNIQUE/
    );

    // a safety copy of the old database was written next to it
    const backups = fs.readdirSync(path.join(dir, 'backups'));
    assert.ok(backups.some((b) => /^pre-v9-.*\.db$/.test(b)));

    // second open: no-op
    const before = dump(db);
    const schemaBefore = db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all();
    db.close();
    const again = openDb(file);
    assert.strictEqual(again.pragma('user_version', { simple: true }), 9);
    assert.deepStrictEqual(dump(again), before);
    assert.deepStrictEqual(again.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all(), schemaBefore);
    assert.deepStrictEqual(again.pragma('foreign_key_check'), []);
    assert.strictEqual(fs.readdirSync(path.join(dir, 'backups')).length, backups.length, 'fără copie nouă la a doua deschidere');
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v9: migrate() run twice on the same connection is idempotent', () => {
  const { dir, file } = tmpFile();
  try {
    buildV8(file);
    const db = openDb(file);
    const before = dump(db);
    migrate(db);
    migrate(db);
    assert.deepStrictEqual(dump(db), before);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the new database and the migrated database have the same tables, columns and types', () => {
  const { dir, file } = tmpFile();
  try {
    buildV8(file);
    const migrated = openDb(file);
    const fresh = openDb(':memory:');
    assert.strictEqual(fresh.pragma('user_version', { simple: true }), 9);
    const shape = (db) =>
      Object.fromEntries(
        TABLES.map((t) => [
          t,
          db
            .pragma(`table_info(${t})`)
            .map((c) => [c.name, c.type, c.notnull, c.pk])
            .sort(),
        ])
      );
    assert.deepStrictEqual(shape(migrated), shape(fresh));
    const fk = (db) =>
      Object.fromEntries(
        TABLES.map((t) => [
          t,
          db
            .pragma(`foreign_key_list(${t})`)
            .map((r) => [r.table, r.from, r.to])
            .sort(),
        ])
      );
    assert.deepStrictEqual(fk(migrated), fk(fresh));
    // fresh database has English defaults
    fresh.exec("INSERT INTO children(name, created_at) VALUES('x', 'x')");
    fresh.exec("INSERT INTO users(username, password_hash, name, created_at) VALUES('u', 'h', 'n', 'x')");
    const u = fresh.prepare('SELECT role, state FROM users').get();
    assert.deepStrictEqual(u, { role: 'parent', state: 'active' });
    migrated.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('old v1 migration (email, without new columns) reaches v9: nume_utilizator -> username, default category', () => {
  const db = new Database(':memory:');
  db.exec(
    `CREATE TABLE utilizatori(
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       email TEXT NOT NULL UNIQUE COLLATE NOCASE,
       parola_hash TEXT NOT NULL, nume TEXT NOT NULL, rol TEXT NOT NULL DEFAULT 'parinte',
       copil_id INTEGER, colector INTEGER NOT NULL DEFAULT 0, stare TEXT NOT NULL DEFAULT 'activ',
       parola_temporara INTEGER NOT NULL DEFAULT 0, creat_la TEXT NOT NULL);
     CREATE TABLE plati(
       id INTEGER PRIMARY KEY AUTOINCREMENT, factura_id INTEGER NOT NULL, suma REAL NOT NULL,
       metoda TEXT NOT NULL, motiv TEXT, marcat_de INTEGER, marcata_la TEXT NOT NULL);`
  );
  db.prepare("INSERT INTO utilizatori(email, parola_hash, nume, creat_la) VALUES('popescu@exemplu.ro','x','Popescu',?)").run('t');
  db.prepare("INSERT INTO plati(factura_id, suma, metoda, marcata_la) VALUES(1, 50, 'cash', ?)").run('t');

  migrate(db);
  const user = db.prepare('SELECT * FROM users').get();
  assert.strictEqual(user.username, 'popescu');
  assert.strictEqual(user.role, 'parent');
  assert.strictEqual(user.state, 'active');
  assert.strictEqual(db.pragma('user_version', { simple: true }), 9);
  assert.ok(db.pragma('table_info(users)').some((c) => c.name === 'session_version'));
  const payment = db.prepare('SELECT * FROM payments').get();
  assert.strictEqual(payment.category, 'teacher'); // old payments stay on the afterschool pocket
  assert.ok(db.pragma('table_info(payments)').some((c) => c.name === 'marked_by_name'));

  migrate(db); // idempotent
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 1);
});
