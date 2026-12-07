'use strict';
/**
 * Creates an administrator account (role `teacher` = same rights as the teacher).
 * Idempotent: if the username exists, changes nothing and says so.
 * The password is temporary: the app asks for it to be changed at first sign-in.
 *
 * Run in the container:
 *   docker exec -i clasa1 sh -c 'cat > /tmp/add-admin.js' < scripts/add-admin.js
 *   docker exec -e NODE_PATH=/app/node_modules -e UTILIZATOR=andrei -e NUME=Andrei \
 *     clasa1 node /tmp/add-admin.js
 */
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');

const username = String(process.env.UTILIZATOR || '').trim();
const name = String(process.env.NUME || username).trim();
if (!/^[a-zA-Z0-9._-]{3,20}$/.test(username)) {
  console.error('UTILIZATOR missing or invalid (3–20 characters: letters, digits, . _ -).');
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
