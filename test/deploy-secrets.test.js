'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'deploy', 'bin', 'clasa1-secrets');
const FAKES = path.join(__dirname, 'fixtures', 'deploy-fakes');
const SECRET = 's'.repeat(40);
const CONFIG = '{"classroomName":"Clasa 1","sessionDays":30}';
const OLD_TIME = new Date('2020-01-01T00:00:00Z');
const skip = spawnSync('bash', ['-c', 'true']).status !== 0 || spawnSync('jq', ['--version']).status !== 0;

function kvBody({ session = SECRET, config = CONFIG, version = 3, omitSession = false } = {}) {
  const data = { config_json: config };
  if (!omitSession) data.session_secret = session;
  return JSON.stringify({ data: { data, metadata: { version } } });
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clasa1-secrets-'));
  const configDir = path.join(dir, 'config');
  const stackRoot = path.join(dir, 'stack');
  const stackDir = path.join(stackRoot, 'stacks', 'clasa1');
  fs.mkdirSync(configDir);
  fs.mkdirSync(stackDir, { recursive: true });
  const configFile = path.join(configDir, 'config.json');
  fs.writeFileSync(configFile, '{"classroomName":"Baseline"}\n');
  const roleFile = path.join(dir, 'role_id');
  const secretFile = path.join(dir, 'secret_id');
  fs.writeFileSync(roleFile, 'role-123\n');
  fs.writeFileSync(secretFile, 'secret-456\n');
  const envFile = path.join(dir, 'deploy.env');
  const env = {
    STACK_VOLUME: stackRoot,
    STACK_DIR: '/app/data/stacks/clasa1',
    CONFIG_DIR: configDir,
    CLI_IMAGE: 'docker:27-cli',
    SECRETS_SOURCE: 'openbao',
    BAO_ADDR: 'https://bao.test:8200',
    BAO_CACERT: path.join(dir, 'ca.pem'),
    BAO_ROLE_ID_FILE: roleFile,
    BAO_SECRET_ID_FILE: secretFile,
    BAO_KV_PATH: 'kv/data/clasa1/prod',
  };
  fs.writeFileSync(
    envFile,
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n'
  );
  return {
    dir,
    configDir,
    stackDir,
    configFile,
    roleFile,
    envFile,
    dockerLog: path.join(dir, 'docker.log'),
    curlLog: path.join(dir, 'curl.log'),
  };
}

function run(ctx, extra = {}) {
  return spawnSync('bash', [SCRIPT, 'refresh'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      CLASA1_DEPLOY_ENV: ctx.envFile,
      PATH: `${FAKES}:${process.env.PATH}`,
      FAKE_LOG: ctx.dockerLog,
      FAKE_CURL_LOG: ctx.curlLog,
      FAKE_CURL_BAO_LOGIN: '{"auth":{"client_token":"tok-123"}}',
      FAKE_CURL_BAO_KV: kvBody(),
      ...extra,
    },
  });
}

function setEnvVar(ctx, key, value) {
  const text = fs.readFileSync(ctx.envFile, 'utf8').replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`);
  fs.writeFileSync(ctx.envFile, text);
}

function curlCalls(ctx) {
  if (!fs.existsSync(ctx.curlLog)) return [];
  return fs.readFileSync(ctx.curlLog, 'utf8').split('\n').filter(Boolean);
}

test('source=file falls back without network', { skip }, () => {
  const ctx = setup();
  setEnvVar(ctx, 'SECRETS_SOURCE', 'file');
  const r = run(ctx);
  assert.strictEqual(r.status, 10, r.stderr);
  assert.match(r.stdout, /fallback: source=file/);
  assert.deepStrictEqual(curlCalls(ctx), [], 'no HTTP calls when source=file');
});

test('happy path writes both files', { skip }, () => {
  const ctx = setup();
  const r = run(ctx);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /openbao v3/);
  assert.ok(!r.stdout.includes(SECRET), 'secret value must not reach stdout');
  assert.ok(!r.stderr.includes(SECRET), 'secret value must not reach stderr');

  assert.strictEqual(fs.readFileSync(path.join(ctx.stackDir, '.env'), 'utf8'), `SESSION_SECRET=${SECRET}\n`);
  assert.strictEqual(fs.statSync(path.join(ctx.stackDir, '.env')).mode & 0o777, 0o600);
  assert.strictEqual(fs.readFileSync(ctx.configFile, 'utf8'), CONFIG);
  assert.strictEqual(fs.statSync(ctx.configFile).mode & 0o777, 0o644);

  const dockerLog = fs.existsSync(ctx.dockerLog) ? fs.readFileSync(ctx.dockerLog, 'utf8') : '';
  assert.ok(dockerLog.includes('docker run') && dockerLog.includes('.env'), 'the .env write goes through the CLI container');
});

test('bao unreachable -> fallback and files untouched', { skip }, () => {
  const ctx = setup();
  const before = fs.readFileSync(ctx.configFile);
  const r = run(ctx, { FAKE_CURL_BAO_FAIL: '1' });
  assert.strictEqual(r.status, 10, r.stderr);
  assert.match(r.stdout, /fallback:/);
  assert.deepStrictEqual(fs.readFileSync(ctx.configFile), before);
});

test('invalid secret data -> fallback', { skip }, () => {
  const cases = [
    kvBody({ session: 'x'.repeat(31) }),
    kvBody({ session: 'a'.repeat(32) + '\n' }),
    kvBody({ config: '{nope' }),
    kvBody({ omitSession: true }),
  ];
  for (const body of cases) {
    const ctx = setup();
    const before = fs.readFileSync(ctx.configFile);
    const r = run(ctx, { FAKE_CURL_BAO_KV: body });
    assert.strictEqual(r.status, 10, `${body}: ${r.stderr}`);
    assert.match(r.stdout, /fallback:/);
    assert.deepStrictEqual(fs.readFileSync(ctx.configFile), before, `${body}: config untouched`);
  }
});

test('missing role_id file -> fallback', { skip }, () => {
  const ctx = setup();
  fs.rmSync(ctx.roleFile);
  const r = run(ctx);
  assert.strictEqual(r.status, 10, r.stderr);
  assert.match(r.stdout, /fallback:/);
  assert.deepStrictEqual(curlCalls(ctx), [], 'no HTTP calls without credentials');
});

test('unchanged content is not rewritten', { skip }, () => {
  const ctx = setup();
  fs.writeFileSync(ctx.configFile, CONFIG);
  fs.utimesSync(ctx.configFile, OLD_TIME, OLD_TIME);
  const r = run(ctx);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.statSync(ctx.configFile).mtimeMs, OLD_TIME.getTime());
});
