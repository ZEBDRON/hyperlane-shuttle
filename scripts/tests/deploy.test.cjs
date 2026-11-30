const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const source = path.resolve(__dirname, '..');
function fixture(t, local = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-deploy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(source, path.join(root, 'scripts'), { recursive: true, filter: file => !file.endsWith('deploy.local.sh') });
  const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
  const stub = (name, body) => { const file = path.join(bin, name); fs.writeFileSync(file, '#!/usr/bin/env bash\nset -euo pipefail\n' + body); fs.chmodSync(file, 0o755); };
  // No real build, SSH connection or upload is made by these tests.
  stub('npx', 'mkdir -p "dist/apps/$3/browser"\nprintf "test" > "dist/apps/$3/browser/index.html"\n');
  stub('ssh', 'printf "ssh %s\\n" "$*" >> "$DEPLOY_TEST_LOG"\n');
  stub('rsync', 'printf "rsync %s\\n" "$*" >> "$DEPLOY_TEST_LOG"\n');
  if (local) fs.writeFileSync(path.join(root, 'scripts/deploy.local.sh'), `
case "$DEPLOY_ENVIRONMENT" in
staging)
  DEPLOY_SSH_SERVER="\${DEPLOY_SSH_SERVER:-staging@example.com}"
  DEPLOY_SSH_PORT="\${DEPLOY_SSH_PORT:-2222}"
  DEPLOY_FRONTEND_ROOT="\${DEPLOY_FRONTEND_ROOT:-/home/test/domains}"
  ;;
production)
  DEPLOY_SSH_SERVER="\${DEPLOY_SSH_SERVER:-production@example.com}"
  ;;
esac
`);
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, DEPLOY_TEST_LOG: path.join(root, 'calls') };
  for (const key of Object.keys(env)) if (/^(DEPLOY_(?!TEST_LOG)|BOOKING_)/.test(key)) delete env[key];
  return {
    run: (script, args = [], overrides = {}) => spawnSync('bash', [path.join(root, 'scripts', script), ...args], { cwd: root, env: { ...env, ...overrides }, encoding: 'utf8' }),
    calls: () => fs.existsSync(env.DEPLOY_TEST_LOG) ? fs.readFileSync(env.DEPLOY_TEST_LOG, 'utf8') : '',
  };
}

test('all deployment shell scripts have valid Bash syntax', () => {
  for (const file of fs.readdirSync(source, { recursive: true })) {
    if (!file.endsWith('.sh') || file.endsWith('.local.sh')) continue;
    const result = spawnSync('bash', ['-n', path.join(source, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
});

test('per-app staging scripts use local configuration and forward dry-run', t => {
  const fixtureFor = fixture(t);
  for (const [app, domain] of [['admin', 'admin-staging.hyperlane.ca'], ['booking', 'staging.hyperlane.ca'], ['driver', 'driver.staging.hyperlane.ca']]) {
    const result = fixtureFor.run(`staging/deploy-${app}.sh`, ['--dry-run']);
    assert.equal(result.status, 0, result.stderr);
    assert(result.stdout.includes(`staging@example.com:/home/test/domains/${domain}/public_html`));
  }
  assert(fixtureFor.calls().includes('--dry-run --itemize-changes'));
});

test('environment overrides local settings and production requires its own document root', t => {
  const fixtureFor = fixture(t);
  const overrides = { DEPLOY_SSH_SERVER: 'override@example.com', DEPLOY_SSH_PORT: '2200', DEPLOY_REMOTE_DIR: '/srv/admin/public_html' };
  const staging = fixtureFor.run('staging/deploy-admin.sh', ['--dry-run'], overrides);
  assert.equal(staging.status, 0, staging.stderr);
  assert(staging.stdout.includes('override@example.com:/srv/admin/public_html'));
  assert(fixtureFor.calls().includes('-p 2200'));
  const missing = fixtureFor.run('prod/deploy-admin.sh', ['--dry-run']);
  assert.notEqual(missing.status, 0); assert(missing.stderr.includes('DEPLOY_REMOTE_DIR'));
  const production = fixtureFor.run('prod/deploy-admin.sh', ['--dry-run'], { DEPLOY_REMOTE_DIR: '/srv/production/public_html' });
  assert.equal(production.status, 0, production.stderr);
  assert(production.stdout.includes('production@example.com:/srv/production/public_html'));
});

test('missing local configuration fails before any build or network calls; backend dry-run uses local settings', t => {
  const missing = fixture(t, false);
  const result = missing.run('staging/deploy-admin.sh', ['--dry-run']);
  assert.notEqual(result.status, 0); assert.equal(missing.calls(), '');
  const configured = fixture(t);
  const backend = configured.run('staging/deploy-hyper-core.sh', ['--dry-run']);
  assert.equal(backend.status, 0, backend.stderr);
  assert(backend.stdout.includes('staging@example.com:/opt/hyper-core/staging'));
  assert.equal(configured.calls(), '');
});
