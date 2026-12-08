'use strict';
/**
 * Adds children to the app database, without duplicates (case-insensitive name comparison).
 * Run in the container:  docker exec -e NUME="Popescu,Ionescu,..." clasa1 node /tmp/add-children.js
 * The names can also come as JSON:  -e NUME_JSON='["Popescu"]'
 */
const Database = require('better-sqlite3');

const db = new Database(process.env.DB_PATH || '/app/data/clasa1.db');
const name = (process.env.NUME_JSON ? JSON.parse(process.env.NUME_JSON) : String(process.env.NUME || '').split(','))
  .map((n) => n.trim())
  .filter(Boolean);

if (!name.length) {
  console.error('No names to add (set NUME or NUME_JSON).');
  process.exit(1);
}

const findByName = db.prepare('SELECT id FROM children WHERE name = ? COLLATE NOCASE');
const insert = db.prepare('INSERT INTO children(name, active, created_at) VALUES(?,1,?)');
const now = new Date().toISOString();

let added = [];
let existed = [];
const tx = db.transaction(() => {
  for (const n of name) {
    const found = findByName.get(n);
    if (found) {
      existed.push(n);
      continue;
    }
    insert.run(n, now);
    added.push(n);
  }
});
tx();

const total = db.prepare('SELECT COUNT(*) AS c FROM children').get().c;
console.log(JSON.stringify({ added: added.length, existed: existed.length, totalChildren: total }));
if (existed.length) console.log('already existed: ' + existed.join(', '));
console.log(
  db
    .prepare('SELECT id, name, active FROM children ORDER BY name COLLATE NOCASE')
    .all()
    .map((r) => `${r.id}. ${r.name}${r.active ? '' : ' (inactive)'}`)
    .join('\n')
);
