'use strict';

// BASE_PATH="" means "serve at the root of the hostname" (albinute.labflix.cfd).
// server.js must not fall back to /clasa1 for an empty value — `||` would.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('un BASE_PATH gol înseamnă rădăcină, nu /clasa1', () => {
  const sursa = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  assert.match(sursa, /process\.env\.BASE_PATH\s*\?\?/);
  assert.doesNotMatch(sursa, /process\.env\.BASE_PATH\s*\|\|/);
});
