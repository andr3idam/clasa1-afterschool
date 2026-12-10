'use strict';

// The identity is carried by tokens in public/app.css. These tests pin the palette, the utilities the
// components share, and the absence of the old honey theme.

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

async function app() {
  const db = openDb(':memory:');
  await seedTeacher(db, loadConfig(null));
  return createApp({ db, config: loadConfig(null), basePath: '', sessionSecret: 's' });
}

test('the stylesheet carries the paper & ink tokens', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.match(css, /--paper:\s*#f7f5ef/);
  assert.match(css, /--ink:\s*#1b1a17/);
  assert.match(css, /--accent:\s*#0f5c42/);
  assert.match(css, /color-scheme:\s*light dark/);
  assert.match(css, /light-dark\(/);
});

test('no honey, no honeycomb, no legacy theme block', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.doesNotMatch(css, /#f6b500/i);
  assert.doesNotMatch(css, /--fagure/);
  assert.doesNotMatch(css, /data-tema="clasic"/);
});

test('utility classes exist for the new components', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  for (const sel of ['.micro', '.num', '.ruled']) assert.ok(css.includes(sel), sel);
});

test('components express their colours through tokens, so dark mode follows', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.match(css, /\.mealChip\.chip-on\s*\{[^}]*background:\s*var\(--accent\)/);
  assert.match(css, /\.mealChip\.chip-on\s*\{[^}]*color:\s*var\(--paper\)/);
  assert.doesNotMatch(css, /#fffaf0|#f6b500/i, 'no hard-coded light palette');
});
test('the wordmark carries no underline trick and no honeycomb clip', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.doesNotMatch(css, /linear-gradient\(transparent 62%/, 'the old honey underline became a strikethrough');
  assert.doesNotMatch(css, /polygon\(14% 0/, 'the honeycomb hexagon is gone');
});
