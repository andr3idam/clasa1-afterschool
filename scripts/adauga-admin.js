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

const utilizator = String(process.env.UTILIZATOR || '').trim();
const nume = String(process.env.NUME || utilizator).trim();
if (!/^[a-zA-Z0-9._-]{3,20}$/.test(utilizator)) {
  console.error('UTILIZATOR lipsă sau invalid (3–20 caractere: litere, cifre, . _ -).');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || '/app/data/clasa1.db');
const exista = db.prepare('SELECT id, rol, stare FROM utilizatori WHERE nume_utilizator = ?').get(utilizator);
if (exista) {
  console.log(JSON.stringify({ ok: true, creat: false, utilizator, rol: exista.rol, stare: exista.stare }));
  process.exit(0);
}

module.exports = (async () => {
  const parola = auth.parolaTemporara();
  const hash = await auth.hashParola(parola);
  db.prepare(
    `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, stare, parola_temporara, creat_la)
     VALUES(?,?,?,'invatatoare','activ',1,?)`
  ).run(utilizator, hash, nume, new Date().toISOString());
  const verificare = await auth.verificaParola(
    parola,
    db.prepare('SELECT parola_hash FROM utilizatori WHERE nume_utilizator = ?').get(utilizator).parola_hash
  );
  console.log(JSON.stringify({ ok: verificare, creat: true, utilizator, rol: 'invatatoare', parola_temporara: parola }));
})();
