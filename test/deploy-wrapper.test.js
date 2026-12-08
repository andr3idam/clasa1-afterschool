'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wrapper = path.join(__dirname, '..', 'deploy', 'bin', 'clasa1-deploy-ssh');
const SHA = '0123456789abcdef0123456789abcdef01234567';
const haveBash = spawnSync('bash', ['-c', 'true']).status === 0;

/**
 * A fake `clasa1-deploy`: records its arguments, one per line, into `calls.log`.
 * The wrapper must never reach it for a refused command.
 */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clasa1-wrapper-'));
  const calls = path.join(dir, 'calls.log');
  const stub = path.join(dir, 'clasa1-deploy');
  fs.writeFileSync(stub, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${calls}"\n`, { mode: 0o755 });
  return { calls, stub };
}

function run(stub, command) {
  return spawnSync('bash', [wrapper], {
    encoding: 'utf8',
    env: { ...process.env, CLASA1_DEPLOY_BIN: stub, SSH_ORIGINAL_COMMAND: command },
  });
}

function recorded(calls) {
  if (!fs.existsSync(calls)) return null;
  return fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean);
}

test('accepts deploy with a 40-hex sha', { skip: !haveBash }, () => {
  const { calls, stub } = setup();
  const r = run(stub, `deploy ${SHA}`);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(recorded(calls), ['deploy', SHA]);
});

test('accepts rollback and status', { skip: !haveBash }, () => {
  for (const command of ['rollback', 'status']) {
    const { calls, stub } = setup();
    const r = run(stub, command);
    assert.strictEqual(r.status, 0, `${command}: ${r.stderr}`);
    assert.deepStrictEqual(recorded(calls), [command]);
  }
});

test('rejects anything but the three commands', { skip: !haveBash }, () => {
  const refused = [
    '',
    'deploy',
    `deploy ${SHA.toUpperCase()}`,
    'deploy 1234567',
    `deploy ${SHA} extra`,
    `deploy ${SHA}; rm -rf /`,
    'deploy $(id)',
    'rollback now',
    'bash',
  ];
  for (const command of refused) {
    const { calls, stub } = setup();
    const r = run(stub, command);
    assert.strictEqual(r.status, 2, `${JSON.stringify(command)} should exit 2, got ${r.status}`);
    assert.match(r.stderr, /refused/, `${JSON.stringify(command)} should say refused on stderr`);
    assert.strictEqual(recorded(calls), null, `${JSON.stringify(command)} must not call the deploy script`);
  }
});
