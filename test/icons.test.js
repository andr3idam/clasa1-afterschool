'use strict';

// The icons and the mark are part of the identity: line art on paper, never the old honey-filled bee.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('icons were regenerated for the new identity', () => {
  const sizes = { 'icon-192.png': 192, 'icon-512.png': 512, 'apple-touch-icon.png': 180, 'favicon.png': 32 };
  for (const [file, size] of Object.entries(sizes)) {
    const buf = fs.readFileSync(path.join(__dirname, '..', 'public', file));
    assert.strictEqual(buf.subarray(1, 4).toString(), 'PNG', file + ' is a PNG');
    assert.strictEqual(buf.readUInt32BE(16), size, file + ' width');
    assert.strictEqual(buf.readUInt32BE(20), size, file + ' height');
  }
});

test('the bee mark is line art on currentColor', () => {
  const bee = fs.readFileSync(path.join(__dirname, '..', 'public', 'bee.svg'), 'utf8');
  assert.match(bee, /currentColor/, 'stroke follows the text colour');
  assert.match(bee, /fill="none"/, 'no filled body');
  assert.doesNotMatch(bee, /#f6b500/, 'no honey');
});
