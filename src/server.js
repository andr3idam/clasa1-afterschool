'use strict';

const { createApp, seedTeacher } = require('./app');
const { openDb } = require('./db');
const { loadConfig, defaultConfigPath } = require('./config');
const d = require('./data');
const path = require('path');
const fs = require('fs');

const PORT = Number(process.env.PORT || 8099);
const BASE_PATH = process.env.BASE_PATH || '/clasa1';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'clasa1.db');
const CONFIG_PATH = defaultConfigPath();

/** Copie zilnică a bazei, păstrată 14 zile. */
function scheduleBackup(db, dbPath) {
  if (!dbPath || dbPath === ':memory:') return;
  const dir = path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const runBackup = () => {
    const name = `clasa1-${new Date().toISOString().slice(0, 10)}.db`;
    db.backup(path.join(dir, name))
      .then(() => {
        const old = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
        while (old.length > 14) fs.unlinkSync(path.join(dir, old.shift()));
      })
      .catch((e) => console.error('[clasa1] backup eșuat:', e.message));
  };
  runBackup();
  setInterval(runBackup, 24 * 3600 * 1000).unref();
}

async function main() {
  const config = loadConfig(CONFIG_PATH);
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = openDb(DB_PATH);
  scheduleBackup(db, DB_PATH);

  const seeded = await seedTeacher(db, config);
  if (seeded) {
    console.log(`[clasa1] cont învățătoare creat: ${config.teacher.username} (schimbă parola la prima intrare)`);
  }

  // calendarul școlar: adaugă zilele fără cursuri care nu au fost notate de învățătoare
  const cal = d.applyCalendar(db);
  console.log(
    `[clasa1] calendar ${cal.year}: +${cal.added.length} zile libere adăugate, ` +
      `${cal.updated.length} reîmprospătate, ${cal.skipped.length} lăsate cum le-a notat învățătoarea`
  );
  for (const s of cal.skipped.slice(0, 10)) {
    console.log(`[clasa1]   zi din calendar păstrată ca notată manual: ${s.date} (${s.name}) — program: ${s.school ? 'da' : 'nu'}`);
  }

  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    console.error('[clasa1] SESSION_SECRET lipsește — aplicația nu pornește fără el.');
    console.error('[clasa1] Generează unul:  openssl rand -hex 32');
    console.error('[clasa1] Apoi pune-l în .env (pe server) sau în mediu, înainte de pornire.');
    process.exit(1);
  }

  const app = createApp({ db, config, basePath: BASE_PATH, sessionSecret: secret, secureCookie: true });
  app.listen(PORT, () => console.log(`[clasa1] http://127.0.0.1:${PORT}${BASE_PATH}/`));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
