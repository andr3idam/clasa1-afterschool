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

const utilizator = String(process.env.UTILIZATOR || '').trim();
if (!utilizator) {
  console.error('Lipsește UTILIZATOR.');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const u = db.prepare('SELECT * FROM utilizatori WHERE nume_utilizator = ?').get(utilizator);
if (!u) {
  console.error('Nu există contul: ' + utilizator);
  console.error('Conturi: ' + db.prepare('SELECT nume_utilizator FROM utilizatori').all().map((r) => r.nume_utilizator).join(', '));
  process.exit(1);
}

const parola = String(process.env.PAROLA || auth.parolaTemporara());

module.exports = (async () => {
  const hash = await auth.hashParola(parola);
  // sesiune_ver + 1: telefoanele care aveau sesiunea veche ies
  db.prepare('UPDATE utilizatori SET parola_hash = ?, parola_temporara = 1, sesiune_ver = sesiune_ver + 1 WHERE id = ?').run(hash, u.id);
  const verificare = await auth.verificaParola(parola, db.prepare('SELECT parola_hash FROM utilizatori WHERE id = ?').get(u.id).parola_hash);
  console.log(JSON.stringify({ ok: verificare, utilizator: u.nume_utilizator, rol: u.rol, parola, parola_temporara: 1 }, null, 1));
})();
