'use strict';

// Cine e logat, în dreapta sus: prenumele/numele de familie pe care îl vede utilizatorul,
// scurt (primul cuvânt), nu numele de utilizator tehnic.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

const CLOCK = () => new Date('2026-12-04T12:00:00Z');

async function makeWorld() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  const db = openDb(':memory:');
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  db.prepare(
    "INSERT INTO users(username, password_hash, name, role, child_id, state, created_at) VALUES('popescu',?, 'Popescu Ana', 'parent', 1, 'active', 'x')"
  ).run(await bcrypt.hash('parola12345', 4));
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: CLOCK });
  return { db, config, app };
}

test('învățătoarea vede numele de utilizator („invatatoare"), nu rolul', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const r = await a.get('/azi');
  assert.match(r.text, /<span class="cine-nume">invatatoare<\/span>/);
  assert.ok(!/Învățătoarea<\/span>/.test(r.text), 'nu scrie rolul');
  assert.strictEqual((r.text.match(/class="iesire"/g) || []).length, 1, 'un singur formular de ieșire');
});

test('„Ieși" nu se vede până nu apeși pe nume', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const r = await a.get('/azi');
  const button = /<button type="submit" class="cine"[^>]*>[\s\S]*?<\/button>/.exec(r.text)[0];
  assert.ok(!/Ieși/.test(button), 'butonul conține doar numele și săgeata');
  assert.match(button, /class="cine-sageata"/);
});

test('părintele vede numele de familie, nu numele de utilizator', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/parinte');
  assert.match(r.text, /<span class="cine-nume">Popescu<\/span>/);
  assert.ok(!/<span class="cine-nume">popescu</.test(r.text), 'nu arată „popescu" tehnic');
});

test('butonul chiar scoate din cont', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await a.get('/azi');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  const logout = await a.post('/logout').type('form').send({ _csrf: csrf });
  assert.strictEqual(logout.status, 302);
  const after = await a.get('/azi');
  assert.strictEqual(after.status, 302);
  assert.match(after.headers.location, /\/login/);
});

test('ieșirea e un meniu sub buton, nu un dialog în mijlocul paginii', async () => {
  const { app } = await makeWorld();
  const js = await request(app).get('/app.js');
  assert.match(js.text, /meniu-user/, 'meniul de ieșire e construit în app.js');
  const css = await request(app).get('/app.css');
  assert.match(css.text, /\.meniu-user\s*\{[^}]*position:\s*fixed/);
  // regresie: `[hidden]` trebuie să bată `display: block` din dialog, altfel câmpul de scris
  // apare degeaba în orice confirmare (bug văzut în producție)
  assert.match(css.text, /dialog\.dialog-suma \[hidden\]\s*\{\s*display:\s*none !important/);
});

test('fără sesiune nu apare butonul (navbar-ul nu se randează)', async () => {
  const { app } = await makeWorld();
  const r = await request(app).get('/login');
  assert.ok(!/class="cine"/.test(r.text));
});

test('numele e escapat, nu injectat ca HTML', async () => {
  const { db, app } = await makeWorld();
  db.prepare("UPDATE users SET name = '<b>x</b> Ana' WHERE username = 'popescu'").run();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/parinte');
  assert.match(r.text, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.ok(!/<b>x<\/b> Ana/.test(r.text));
});
