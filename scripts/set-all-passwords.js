'use strict';
/**
 * Sets the SAME password on every account and signs out the old sessions.
 * Meant for "hand one password to all the parents" moments.
 *
 * Run with the app stopped (a read-write side connection under a running app
 * unlinks the WAL — see AGENTS.md pitfall 16), for example:
 *
 *   docker stop clasa1
 *   cat scripts/set-all-passwords.js | docker run -i --rm -v clasa1_clasa1_data:/app/data \
 *     -e PAROLA='...' -e NODE_PATH=/app/node_modules -w /app --entrypoint node clasa1:2 -
 *   docker start clasa1
 *
 * PAROLA is required. SCHIMBA_LA_PRIMA=1 also forces a change at first sign-in
 * (default 0: the password works as given). A backup is written to
 * /app/data/backups/ before anything is changed.
 */
const path = require('path');
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');

const password = String(process.env.PAROLA || '');
const forceChange = String(process.env.SCHIMBA_LA_PRIMA || '0') === '1';
if (!password) {
  console.error('PAROLA is missing.');
  process.exit(1);
}

const dbPath = process.env.DB_PATH || '/app/data/clasa1.db';
const db = openDb(dbPath);

(async () => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(path.dirname(dbPath), 'backups', 'inainte-parole-' + stamp + '.db');
  await db.backup(backupPath);
  console.log('backup: ' + backupPath);

  const users = db.prepare('SELECT id, username, role FROM users ORDER BY id').all();
  const hash = await auth.hashPassword(password);

  const run = db.transaction((rows) => {
    const st = db.prepare(
      'UPDATE users SET password_hash = ?, temporary_password = ?, session_version = session_version + 1 WHERE id = ?'
    );
    for (const u of rows) st.run(hash, forceChange ? 1 : 0, u.id);
  });
  run(users);

  const check = await auth.verifyPassword(password, db.prepare('SELECT password_hash FROM users WHERE id = ?').get(users[0].id).password_hash);
  console.log(
    JSON.stringify(
      {
        ok: check,
        temporary_password: forceChange ? 1 : 0,
        accounts: users.map((u) => u.username + ' (' + u.role + ')'),
      },
      null,
      1
    )
  );
  db.close();
})();
