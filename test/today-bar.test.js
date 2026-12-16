'use strict';

// The bottom bar on Azi keeps only the four "everyone" actions, on a single row with short
// labels; "zi liberă" moved into the day header as a small link under the date, with a
// confirmation in the browser (public/azi.js). The live counter and the save state moved
// into the day summary strip at the top.

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CONFIG = loadConfig(null);
CONFIG.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };

async function build() {
  const db = openDb(':memory:');
  await seedTeacher(db, CONFIG);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config: CONFIG, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-03T12:00:00Z') });
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return { db, a };
}

test('bara de jos: patru acțiuni „pentru toți", pe un singur rând, cu etichete scurte', async () => {
  const { a } = await build();
  const t = (await a.get('/azi?data=2026-12-03')).text;
  const bar = t.slice(t.indexOf('<div class="baralipita">'), t.indexOf('</main>'));
  assert.ok(!/class="contor"/.test(bar), 'the counter is no longer in the bar');
  assert.strictEqual((bar.match(/class="rand-butoane bara-4"/g) || []).length, 1, 'un singur rând, clasa bara-4');
  const fields = [...bar.matchAll(/name="(present|meal_order)" value="(\d)"/g)].map((m) => m[1] + '=' + m[2]);
  assert.deepStrictEqual(fields, ['present=1', 'present=0', 'meal_order=1', 'meal_order=0']);
  assert.ok(!/name="school"/.test(bar), '„zi liberă" nu mai stă în bară');
  const etichete = [...bar.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1].trim());
  assert.deepStrictEqual(etichete, ['Toți', 'Nimeni', '🍽 Cu masă', 'Fără masă']);
  // numele lung rămâne pentru cititoarele de ecran
  const labels = [...bar.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(labels, ['Toți prezenți', 'Toți absenți', 'Masă pentru toți', 'Fără masă pentru toți']);
});

test('ziua liberă e un link mic sub dată, care trimite școala pe 0', async () => {
  const { a } = await build();
  const t = (await a.get('/azi?data=2026-12-03')).text;
  const antet = t.match(/<header class="zihead">[\s\S]*?<\/header>/)[0];
  assert.match(antet, /data-libera/);
  const bucata = antet.match(/<form method="post" action="\/azi\/zi" data-libera class="legatura-libera">[\s\S]*?<\/form>/)[0];
  assert.match(bucata, /name="school" value="0"/);
  assert.match(bucata, /marchează liberă/);
});

test('într-o zi fără program (weekend) linkul nu apare', async () => {
  const { a } = await build();
  const t = (await a.get('/azi?data=2026-12-05')).text; // sâmbătă
  assert.doesNotMatch(t, /data-libera/);
});

test('azi.js cere confirmare înainte de a marca ziua liberă', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'azi.js'), 'utf8');
  assert.match(js, /form\[data-libera\]/);
  assert.match(js, /askConfirmation/);
  assert.match(js, /Marchezi ziua liberă\?/);
});
