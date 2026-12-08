'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'deploy', 'bin', 'clasa1-deploy');
const FAKES = path.join(__dirname, 'fixtures', 'deploy-fakes');
const OLD_SHA = '1'.repeat(40);
const NEW_SHA = '2'.repeat(40);
const skip = spawnSync('bash', ['-c', 'true']).status !== 0 || spawnSync('jq', ['--version']).status !== 0;

// Defaults every test inherits; individual cases override what they exercise.
const GOOD = {
  FAKE_LABEL_SHA: NEW_SHA,
  FAKE_CURL_COMPARE: '{"status":"behind"}',
  FAKE_CURL_HEALTH: '{"ok":true}',
  FAKE_HEALTH: 'healthy',
};

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clasa1-deploy-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state);
  fs.mkdirSync(path.join(dir, 'config'));
  const envFile = path.join(dir, 'deploy.env');
  const dockerLog = path.join(dir, 'docker.log');
  const deployLog = path.join(dir, 'deploy.log');
  fs.writeFileSync(
    envFile,
    [
      'IMAGE_REPO=ghcr.io/andr3idam/clasa1',
      'GITHUB_REPO=andr3idam/clasa1-afterschool',
      'GITHUB_API=https://api.github.com',
      'CONTAINER=clasa1',
      'PROD_TAG=clasa1:2',
      'DATA_VOLUME=clasa1_clasa1_data',
      'STACK_VOLUME=dockhand_data',
      'STACK_DIR=/app/data/stacks/clasa1',
      'CLI_IMAGE=docker:27-cli',
      `CONFIG_DIR=${path.join(dir, 'config')}`,
      `STATE_DIR=${state}`,
      `LOG_FILE=${deployLog}`,
      'HEALTH_URL=http://127.0.0.1:8099/healthz',
      'HEALTH_TIMEOUT=2',
      'HEALTH_INTERVAL=0.1',
      'BACKUP_KEEP=10',
      'ROLLBACK_DB_MAX_AGE=60',
      'SECRETS_SOURCE=file',
    ].join('\n') + '\n'
  );
  return { dir, state, envFile, dockerLog, deployLog };
}

function run(ctx, args, env = {}) {
  return spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      CLASA1_DEPLOY_ENV: ctx.envFile,
      PATH: `${FAKES}:${process.env.PATH}`,
      FAKE_LOG: ctx.dockerLog,
      ...env,
    },
  });
}

function dockerCalls(ctx) {
  if (!fs.existsSync(ctx.dockerLog)) return [];
  return fs.readFileSync(ctx.dockerLog, 'utf8').split('\n').filter(Boolean);
}

function deployLog(ctx) {
  return fs.existsSync(ctx.deployLog) ? fs.readFileSync(ctx.deployLog, 'utf8') : '';
}

function stateFile(ctx, name) {
  const file = path.join(ctx.state, name);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null;
}

function writeState(ctx, name, value) {
  fs.writeFileSync(path.join(ctx.state, name), value + '\n');
}

function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `T${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

async function waitForFile(file, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fs.existsSync(file)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

test('happy path deploys and records state', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], GOOD);
  assert.strictEqual(r.status, 0, r.stderr);

  assert.strictEqual(stateFile(ctx, 'current_sha'), NEW_SHA);
  assert.strictEqual(stateFile(ctx, 'previous_sha'), OLD_SHA);
  assert.match(deployLog(ctx), /result=ok/);
  assert.match(deployLog(ctx), /secrets=fallback/);

  const calls = dockerCalls(ctx);
  const at = (needle) => calls.findIndex((c) => c.includes(needle));
  assert.ok(at('docker pull') >= 0, 'pull');
  assert.ok(at('revision') > at('docker pull'), 'label inspect after pull');
  assert.ok(at('backup') > at('revision'), 'backup after label');
  assert.ok(at('docker tag') > at('backup'), 'tag after backup');
  assert.ok(at('docker run') > at('docker tag'), 'compose after tag');

  const tags = calls.filter((c) => c.startsWith('docker tag'));
  assert.strictEqual(tags.length, 3, tags.join('\n'));
  assert.ok(
    tags.every((tag) => !tag.includes('clasa1:1')),
    tags.join('\n')
  );

  const raw = fs.readFileSync(ctx.dockerLog, 'utf8');
  assert.match(raw, /new D\('\/app\/data\/clasa1\.db', \{ readonly: true \}\);\ndb\.backup/, 'backup opens the DB readonly');
});

test('sha not on main is refused', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], { ...GOOD, FAKE_CURL_COMPARE: '{"status":"diverged"}' });
  assert.strictEqual(r.status, 3, r.stderr);
  assert.ok(!dockerCalls(ctx).some((c) => c.startsWith('docker pull')), 'no pull for a refused SHA');
});

test('label mismatch is refused', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], { ...GOOD, FAKE_LABEL_SHA: OLD_SHA });
  assert.strictEqual(r.status, 3, r.stderr);
  assert.ok(!dockerCalls(ctx).some((c) => c.startsWith('docker tag')), 'no tag when the label is wrong');
});

test('pull failure exits 4', { skip }, () => {
  const ctx = setup();
  const r = run(ctx, ['deploy', NEW_SHA], { ...GOOD, FAKE_PULL_FAIL: '1' });
  assert.strictEqual(r.status, 4, r.stderr);
  assert.match(deployLog(ctx), /result=failed/);
});

test('backup failure exits 5 and touches nothing', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], { ...GOOD, FAKE_BACKUP_FAIL: '1' });
  assert.strictEqual(r.status, 5, r.stderr);
  assert.match(deployLog(ctx), /result=failed/);
  const calls = dockerCalls(ctx);
  assert.ok(!calls.some((c) => c.startsWith('docker tag')), 'no tag');
  assert.ok(!calls.some((c) => c.startsWith('docker run')), 'no compose');
});

test('unhealthy rolls back image only when schema unchanged', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], {
    ...GOOD,
    FAKE_HEALTH: 'unhealthy',
    FAKE_USER_VERSION_BEFORE: '8',
    FAKE_USER_VERSION_AFTER: '8',
  });
  assert.strictEqual(r.status, 6, r.stderr);
  const calls = dockerCalls(ctx);
  assert.ok(
    calls.some((c) => c === 'docker tag clasa1:previous clasa1:2'),
    'previous retagged as PROD_TAG'
  );
  assert.ok(!calls.some((c) => c.startsWith('docker stop')), 'no stop when the schema did not change');
  assert.ok(!calls.some((c) => c.includes('rolledback')), 'no DB restore');
  assert.match(deployLog(ctx), /result=rolled-back/);
  assert.strictEqual(stateFile(ctx, 'current_sha'), OLD_SHA);
});

test('unhealthy restores DB when user_version changed', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], {
    ...GOOD,
    FAKE_HEALTH: 'unhealthy',
    FAKE_USER_VERSION_BEFORE: '8',
    FAKE_USER_VERSION_AFTER: '9',
  });
  assert.strictEqual(r.status, 6, r.stderr);
  const calls = dockerCalls(ctx);
  assert.ok(
    calls.some((c) => c.startsWith('docker stop')),
    'container stopped before restore'
  );
  const restore = calls.find((c) => c.includes('rolledback'));
  assert.ok(restore, 'post-deploy DB kept as rolledback copy');
  assert.ok(restore.includes('cp'), 'restore copies the pre-deploy backup');
});

test('200 without ok:true is unhealthy', { skip }, () => {
  for (const body of ['{"ok":false}', '<html>502</html>']) {
    const ctx = setup();
    writeState(ctx, 'current_sha', OLD_SHA);
    const r = run(ctx, ['deploy', NEW_SHA], { ...GOOD, FAKE_CURL_HEALTH: body });
    assert.strictEqual(r.status, 6, `${body}: ${r.stderr}`);
  }
});

test('unhealthy deploy and unhealthy rollback exits 7', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], {
    ...GOOD,
    FAKE_HEALTH: 'unhealthy',
    FAKE_ROLLBACK_HEALTH: 'unhealthy',
  });
  assert.strictEqual(r.status, 7, r.stderr);
  assert.match(deployLog(ctx), /result=failed/);
});

test('rollback without a recorded previous sha exits 7 and leaves state alone', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', NEW_SHA);
  const r = run(ctx, ['rollback'], GOOD);
  assert.strictEqual(r.status, 7, r.stderr);
  assert.match(r.stderr, /nothing to roll back/);
  assert.strictEqual(stateFile(ctx, 'current_sha'), NEW_SHA);
  assert.deepStrictEqual(dockerCalls(ctx), [], 'no docker calls');
});

test('manual rollback refuses a stale backup when the schema changed', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', NEW_SHA);
  writeState(ctx, 'previous_sha', OLD_SHA);
  writeState(ctx, 'user_version', '8');
  writeState(ctx, 'last_backup', `pre-deploy-${NEW_SHA.slice(0, 12)}-20200101T000000.db`);
  const r = run(ctx, ['rollback'], { ...GOOD, FAKE_USER_VERSION_BEFORE: '9' });
  assert.strictEqual(r.status, 7, r.stderr);
  assert.match(r.stderr, /manual DB restore needed/);
  assert.ok(!dockerCalls(ctx).some((c) => c.includes('rolledback')), 'no restore attempted');
});

test('manual rollback restores a recent backup when the schema changed', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', NEW_SHA);
  writeState(ctx, 'previous_sha', OLD_SHA);
  writeState(ctx, 'user_version', '8');
  writeState(ctx, 'last_backup', `pre-deploy-${NEW_SHA.slice(0, 12)}-${timestamp()}.db`);
  const r = run(ctx, ['rollback'], { ...GOOD, FAKE_USER_VERSION_BEFORE: '9' });
  assert.strictEqual(r.status, 0, r.stderr);
  const calls = dockerCalls(ctx);
  assert.ok(
    calls.some((c) => c.startsWith('docker stop')),
    'container stopped'
  );
  assert.ok(
    calls.some((c) => c.includes('rolledback')),
    'DB restored'
  );
});

test('rollback without previous exits 7 and changes nothing', { skip }, () => {
  const ctx = setup();
  const r = run(ctx, ['rollback'], { ...GOOD, FAKE_HAS_PREVIOUS: '0' });
  assert.strictEqual(r.status, 7, r.stderr);
  assert.match(r.stderr, /nothing to roll back/);
  const calls = dockerCalls(ctx);
  assert.ok(!calls.some((c) => c.startsWith('docker tag')), 'no tag');
  assert.ok(!calls.some((c) => c.startsWith('docker run')), 'no compose');
});

test('lock held → busy', { skip }, async () => {
  const ctx = setup();
  const lock = path.join(ctx.state, 'deploy.lock');
  const ready = path.join(ctx.dir, 'lock-ready');
  const child = spawn('bash', ['-c', `exec 9>"${lock}"; flock 9; : > "${ready}"; sleep 10`]);
  try {
    assert.ok(await waitForFile(ready, 5000), 'child acquired the lock');
    const started = Date.now();
    const r = run(ctx, ['deploy', NEW_SHA], GOOD);
    assert.strictEqual(r.status, 8, r.stderr);
    assert.ok(Date.now() - started < 2000, 'busy is returned immediately');
    assert.deepStrictEqual(dockerCalls(ctx), [], 'no docker calls while busy');
  } finally {
    child.kill('SIGKILL');
  }
});

test('same sha already running is a no-op', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', NEW_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], GOOD);
  assert.strictEqual(r.status, 0, r.stderr);
  const calls = dockerCalls(ctx);
  assert.ok(!calls.some((c) => c.startsWith('docker tag')), 'no tag');
  assert.ok(!calls.some((c) => c.startsWith('docker run')), 'no compose');
});

test('status prints current, previous, health, secrets source', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', NEW_SHA);
  writeState(ctx, 'previous_sha', OLD_SHA);
  const r = run(ctx, ['status'], GOOD);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`current: ${NEW_SHA}`));
  assert.match(r.stdout, new RegExp(`previous: ${OLD_SHA}`));
  assert.match(r.stdout, /health: healthy/);
  assert.match(r.stdout, /secrets source: file/);
  assert.ok(!/[0-9a-f]{64}/.test(r.stdout), 'no secret values');
  assert.ok(!r.stdout.includes('SESSION_SECRET'), 'no secret names with values');
});

test('secrets fallback does not fail the deploy', { skip }, () => {
  const ctx = setup();
  writeState(ctx, 'current_sha', OLD_SHA);
  const r = run(ctx, ['deploy', NEW_SHA], GOOD);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(deployLog(ctx), /secrets=fallback/);
});
