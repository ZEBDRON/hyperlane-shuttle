const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');
const filename = path.join(__dirname, '../src/app/shared/database/initialize-schema.ts');
const loaded = new Module(filename, module);
loaded.paths = module.paths;
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, filename);
const { initializeSchema } = loaded.exports;
const schema = fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8');
const tables = [...schema.matchAll(/CREATE TABLE `([^`]+)`/g)].map(match => match[1]);
function fixture(existing = [], acquired = 1, failCreate = false) {
  const calls = [];
  const runner = { connect: async () => calls.push('connect'), release: async () => calls.push('release'), query: async sql => {
    calls.push(sql);
    if (sql.includes('GET_LOCK')) return [{ acquired }];
    if (sql.includes('information_schema.TABLES')) return existing.map(name => ({ name }));
    if (failCreate && sql.startsWith('CREATE TABLE')) throw new Error('DDL failed');
    return [];
  } };
  return { calls, source: { createQueryRunner: () => runner } };
}
test('fresh startup creates the complete baseline before releasing its connection lock', async () => {
  const { source, calls } = fixture();
  await initializeSchema(source, schema);
  assert.equal(calls.filter(sql => sql.startsWith('CREATE TABLE')).length, tables.length);
  assert.equal(tables.length, 25);
  for (const name of ['hyper_core_sessions','hyper_core_otp_challenges','hyper_core_outbox','shuttle_admins']) {
    assert(calls.some(sql => sql.startsWith('CREATE TABLE `' + name + '`')));
  }
  assert(calls.findIndex(sql => sql.includes('GET_LOCK')) < calls.findIndex(sql => sql.startsWith('CREATE TABLE')));
  assert(calls.at(-2).includes('RELEASE_LOCK'));
  assert.equal(calls.at(-1), 'release');
});
test('subsequent startups leave a complete existing database unchanged', async () => {
  const { source, calls } = fixture(tables);
  await initializeSchema(source, schema);
  assert(!calls.some(sql => /^(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE)/.test(sql)));
});
test('partial and PHP databases fail with missing-table details before any changes', async () => {
  const { source, calls } = fixture(['shuttle_users','shuttle_routes']);
  await assert.rejects(initializeSchema(source, schema), /missing Hyper Core tables:.*hyper_core_auth_accounts/);
  assert(!calls.some(sql => /^(CREATE|ALTER|DROP)/.test(sql)));
  assert(calls.at(-2).includes('RELEASE_LOCK'));
  assert.equal(calls.at(-1), 'release');
});
test('lock timeout refuses initialization and releases the connection', async () => {
  const { source, calls } = fixture([], 0);
  await assert.rejects(initializeSchema(source, schema), /initialization lock/);
  assert(!calls.some(sql => sql.startsWith('CREATE TABLE') || sql.includes('RELEASE_LOCK')));
  assert.equal(calls.at(-1), 'release');
});
test('failed DDL releases the lock and connection and propagates the failure', async () => {
  const { source, calls } = fixture([], 1, true);
  await assert.rejects(initializeSchema(source, schema), /DDL failed/);
  assert(calls.at(-2).includes('RELEASE_LOCK'));
  assert.equal(calls.at(-1), 'release');
});
