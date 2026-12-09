'use strict';

// The attendance row keeps working without JS: same form, same submit buttons, same words. Only the
// skin changes — a tick box and a meal chip, both exposing state through aria-pressed.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

async function world() {
  const config = loadConfig(null);
  config.teacher = { username: 'invatatoare', initialPassword: 'parola12345' };
  const db = openDb(':memory:');
  await seedTeacher(db, config);
  db.prepare('UPDATE users SET temporary_password = 0').run();
  db.prepare("INSERT INTO children(name, active, created_at) VALUES('Popescu Ana', 1, 'x')").run();
  const app = createApp({ db, config, basePath: '', sessionSecret: 's', clock: () => new Date('2026-12-09T10:00:00Z') });
  const agent = request.agent(app);
  await agent.post('/login').type('form').send({ username: 'invatatoare', password: 'parola12345' });
  return { agent, app };
}

test('the attendance row uses a tick and a meal chip, and still submits without JS', async () => {
  const { agent } = await world();
  const page = await agent.get('/azi');
  const tick = /<button type="submit"[^>]*data-camp="present"[^>]*>/.exec(page.text)[0];
  assert.match(tick, /class="tick /, 'the tick class is painted server-side');
  assert.match(tick, /aria-pressed="(true|false)"/, 'state is exposed to assistive tech');
  const chip = /<button type="submit"[^>]*data-camp="meal_order"[^>]*>/.exec(page.text)[0];
  assert.match(chip, /class="mealChip /);
  assert.match(chip, /aria-pressed="(true|false)"/);
});

test('the words stay, so the teacher reads the same screen', async () => {
  const { agent } = await world();
  const page = await agent.get('/azi');
  assert.ok(page.text.includes('Prezent'), 'the label is unchanged');
  assert.ok(page.text.includes('Fără masă'), 'the meal label is unchanged');
});
