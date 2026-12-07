'use strict';
/**
 * Creează un cont de administrator (rol `invatatoare` = aceleași drepturi ca învățătoarea).
 * Idempotent: dacă numele de utilizator există, nu schimbă nimic și spune asta.
 * Parola e temporară: aplicația cere schimbarea ei la prima intrare.
 *
 * Rulare în container:
 *   docker exec -i clasa1 sh -c 'cat > /tmp/adauga-admin.js' < scripts/adauga-admin.js
 *   docker exec -e NODE_PATH=/app/node_modules -e UTILIZATOR=andrei -e NUME=Andrei \
 *     clasa1 node /tmp/adauga-admin.js
 */
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');

const username = String(process.env.USERNAME || '').trim();
const name = String(process.env.NAME || username).trim();
if (!/^[a-zA-Z0-9._-]{3,20}$/.test(username)) {
  console.error('UTILIZATOR lipsă sau invalid (3–20 caractere: litere, cifre, . _ -).');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const exists = db.prepare('SELECT id, role, state FROM users WHERE username = ?').get(username);
if (exists) {
  console.log(JSON.stringify({ ok: true, created: false, username, role: exists.role, state: exists.state }));
  process.exit(0);
}

module.exports = (async () => {
  const password = auth.temporaryPassword();
  const hash = await auth.hashPassword(password);
  db.prepare(
    `INSERT INTO users(username, password_hash, name, role, state, temporary_password, created_at)
     VALUES(?,?,?,'teacher','active',1,?)`
  ).run(username, hash, name, new Date().toISOString());
  const check = await auth.verifyPassword(
    password,
    db.prepare('SELECT password_hash FROM users WHERE username = ?').get(username).password_hash
  );
  console.log(JSON.stringify({ ok: check, created: true, username, role: 'teacher', temporary_password: password }));
})();
