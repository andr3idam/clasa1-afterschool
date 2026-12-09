'use strict';

// „Cum se folosește": the help page, a link in the menu under the name (above logout) and in the footer.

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
  return { app };
}

test('the teacher sees the help page, with the steps per screen', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const r = await a.get('/ajutor');
  assert.strictEqual(r.status, 200);
  for (const word of ['Azi', 'Luna', 'Facturi', 'Plăți', 'Copii', 'Cum se folosește']) {
    assert.ok(r.text.includes(word), 'the page mentions ' + word);
  }
  assert.match(r.text, /se consideră toți prezenți/);
});

test('the parent also has access to help', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/ajutor');
  assert.strictEqual(r.status, 200);
});

test('without a session, help leads to login', async () => {
  const { app } = await makeWorld();
  const r = await request(app).get('/ajutor');
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/login/);
});

test('the link is only in the menu under the name, not in the footer', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await a.get('/azi');
  // the help entry lives inside the user popover (hidden until opened), not in the footer
  const menu = /<div id="meniu-user"[\s\S]*?<\/div>/.exec(page.text);
  assert.ok(menu, 'the user menu exists in the markup');
  assert.match(menu[0], /Cum se folosește/, 'the menu has the „Cum se folosește" entry');
  assert.match(menu[0], /\/ajutor/, 'the menu leads to /ajutor');
  const footer = /<p class="comutator-tema">[\s\S]*?<\/p>/.exec(page.text);
  assert.ok(footer, 'the theme switcher is still in the footer');
  assert.ok(!/Cum se folosește/.test(footer[0]), 'the footer no longer has the link');
  // regression: the menu must not be rebuilt in JS again
  const js = await request(app).get('/app.js');
  assert.ok(!/meniu-user/.test(js.text), 'the menu is markup, not JS');
});
