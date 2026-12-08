'use strict';
/**
 * Resets an account's password directly in the database (used when you are not logged in as admin).
 * Sets a temporary password and forces a change at first sign-in.
 *
 * Run in the container:
 *   docker exec -e NODE_PATH=/app/node_modules -w /app -e UTILIZATOR=invatatoare \
 *     clasa1 node /tmp/reset-password.js
 * Optional -e PAROLA=... (otherwise an 8-character one is generated).
 */
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');

const username = String(process.env.UTILIZATOR || '').trim();
if (!username) {
  console.error('UTILIZATOR is missing.');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
if (!u) {
  console.error('No such account: ' + username);
  console.error(
    'Accounts: ' +
      db
        .prepare('SELECT username FROM users')
        .all()
        .map((r) => r.username)
        .join(', ')
  );
  process.exit(1);
}

const password = String(process.env.PAROLA || auth.temporaryPassword());

module.exports = (async () => {
  const hash = await auth.hashPassword(password);
  // session_version + 1: phones with the old session are signed out
  db.prepare('UPDATE users SET password_hash = ?, temporary_password = 1, session_version = session_version + 1 WHERE id = ?').run(
    hash,
    u.id
  );
  const check = await auth.verifyPassword(password, db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id).password_hash);
  console.log(JSON.stringify({ ok: check, username: u.username, role: u.role, password, temporary_password: 1 }, null, 1));
})();
