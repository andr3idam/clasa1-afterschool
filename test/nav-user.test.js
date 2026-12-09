'use strict';

// Who is logged in, top right: the first name/last name the user sees,
// short (the first word), not the technical username.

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

test('the teacher sees the username („invatatoare"), not the role', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const r = await a.get('/azi');
  assert.match(r.text, /<span class="cine-nume">invatatoare<\/span>/);
  assert.ok(!/Învățătoarea<\/span>/.test(r.text), 'does not show the role');
  assert.strictEqual((r.text.match(/class="iesire"/g) || []).length, 1, 'a single logout form');
});

test('„Ieși" is not visible until you press the name', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const r = await a.get('/azi');
  const button = /<button type="submit" class="cine"[^>]*>[\s\S]*?<\/button>/.exec(r.text)[0];
  assert.ok(!/Ieși/.test(button), 'the button contains only the name and the arrow');
  assert.match(button, /class="cine-sageata"/);
  // the visible, JS-enabled control is a popover trigger opened by a tap
  assert.match(r.text, /<button type="button" class="cine" popovertarget="meniu-user"/);
  const menu = /<div id="meniu-user"[\s\S]*?<\/div>/.exec(r.text)[0];
  assert.match(menu, /Ieși din cont/);
});

test('the parent sees the family name, not the username', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/parinte');
  assert.match(r.text, /<span class="cine-nume">Popescu<\/span>/);
  assert.ok(!/<span class="cine-nume">popescu</.test(r.text), 'does not show the technical „popescu"');
});

test('the button really logs out', async () => {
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

test('logout is a native popover under the button, not a dialog in the middle of the page', async () => {
  const { app } = await makeWorld();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  const page = await a.get('/azi');
  // the menu is markup with a popover attribute; the platform handles light dismiss and Esc
  assert.match(page.text, /<div id="meniu-user" class="meniu-user" popover/);
  assert.match(page.text, /<\/nav>\s*<div id="meniu-user"/);
  // ...and it is no longer built by hand in JS
  const js = await request(app).get('/app.js');
  assert.ok(!/meniu-user/.test(js.text), 'app.js no longer builds the menu');
  const css = await request(app).get('/app.css');
  assert.match(css.text, /\.meniu-user\s*\{[^}]*position:\s*fixed/);
  assert.match(css.text, /position-anchor:\s*--cine/, 'the popover is anchored to the button');
  // regression: `[hidden]` must beat `display: block` from the dialog, otherwise the typing field
  // shows up pointlessly in every confirmation (bug seen in production)
  assert.match(css.text, /dialog\.dialog-suma \[hidden\]\s*\{\s*display:\s*none !important/);
});

test('without a session the button does not appear (the navbar does not render)', async () => {
  const { app } = await makeWorld();
  const r = await request(app).get('/login');
  assert.ok(!/class="cine"/.test(r.text));
});

test('the name is escaped, not injected as HTML', async () => {
  const { db, app } = await makeWorld();
  db.prepare("UPDATE users SET name = '<b>x</b> Ana' WHERE username = 'popescu'").run();
  const a = request.agent(app);
  await a.post('/login').type('form').send({ username: 'popescu', password: 'parola12345' });
  const r = await a.get('/parinte');
  assert.match(r.text, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.ok(!/<b>x<\/b> Ana/.test(r.text));
});
