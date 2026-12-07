'use strict';
/**
 * Resetează parola unui cont direct în bază (folosit când nu ești logat ca admin).
 * Pune parola temporară și forțează schimbarea la prima intrare.
 *
 * Rulare în container:
 *   docker exec -e NODE_PATH=/app/node_modules -w /app -e UTILIZATOR=invatatoare \
 *     clasa1 node /tmp/reset-parola.js
 * Opțional -e PAROLA=... (altfel se generează una de 8 caractere).
 */
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');

const username = String(process.env.USERNAME || '').trim();
if (!username) {
  console.error('Lipsește UTILIZATOR.');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
if (!u) {
  console.error('Nu există contul: ' + username);
  console.error('Conturi: ' + db.prepare('SELECT username FROM users').all().map((r) => r.username).join(', '));
  process.exit(1);
}

const password = String(process.env.PASSWORD || auth.temporaryPassword());

module.exports = (async () => {
  const hash = await auth.hashPassword(password);
  // sesiune_ver + 1: telefoanele care aveau sesiunea veche ies
  db.prepare('UPDATE users SET password_hash = ?, temporary_password = 1, session_version = session_version + 1 WHERE id = ?').run(hash, u.id);
  const check = await auth.verifyPassword(password, db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id).password_hash);
  console.log(JSON.stringify({ ok: check, username: u.username, role: u.role, password, temporary_password: 1 }, null, 1));
})();
