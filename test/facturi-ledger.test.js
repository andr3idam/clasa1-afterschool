'use strict';

// The month total is a ledger opening: micro label, one big tabular figure, one caption line.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

async function teacher() {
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

test('the month total is a ledger block with tabular figures', async () => {
  const { agent } = await teacher();
  const page = await agent.get('/facturi?luna=2026-12');
  assert.strictEqual(page.status, 200);
  const ledger = /<div class="ledger">[\s\S]*?<\/div>/.exec(page.text);
  assert.ok(ledger, 'the ledger block exists');
  assert.match(ledger[0], /class="micro"/, 'micro label');
  assert.match(ledger[0], /<big class="num">[\d.,]+ lei</, 'big tabular figure with the unit');
});

test('the invoice table keeps its scroll region and caption', async () => {
  const { agent } = await teacher();
  const page = await agent.get('/facturi?luna=2026-12');
  assert.match(page.text, /role="region"/);
  assert.match(page.text, /class="tabel-caption"/);
});
