const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const filename = join(__dirname, '../src/app/modules/notifications/outbox-cron.ts');
const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
});
const exportsUnderTest = {};
vm.runInNewContext(outputText, {
  exports: exportsUnderTest,
  require: moduleName => moduleName.endsWith('/file-logger') ? { errorFields: () => ({}) } : require(moduleName),
});

const token = 'a'.repeat(64);
const authorized = `Bearer ${token}`;

function cronHandler(outbox) {
  let handler;
  const express = { post: (path, callback) => {
    assert.equal(path, '/api/v1/internal/outbox/run');
    handler = callback;
  } };
  exportsUnderTest.registerOutboxCron(express, token, outbox, { event() {} });

  return async authorization => {
    const result = { status: 200 };
    await handler({ get: () => authorization }, {
      sendStatus: code => { result.status = code; },
      status(code) { result.status = code; return this; },
      json: payload => { result.body = { ...payload }; },
    });
    return result;
  };
}

test('cron requires the configured bearer and caps a run at 25 jobs', async () => {
  let scheduled = 0;
  let jobs = 0;
  const run = cronHandler({
    schedule: async () => { scheduled++; },
    processNext: async () => { jobs++; return true; },
  });
  assert.equal((await run()).status, 401);
  assert.equal((await run('Bearer invalid')).status, 401);
  assert.equal(scheduled, 0);
  assert.deepEqual(await run(authorized), { status: 200, body: { processed: 25 } });
  assert.equal(scheduled, 1);
  assert.equal(jobs, 25);
});

test('cron rejects overlapping calls and releases the guard after an error', async () => {
  let rejectSchedule;
  const scheduled = new Promise((_, reject) => { rejectSchedule = reject; });
  let calls = 0;
  const run = cronHandler({
    schedule: async () => { if (++calls === 1) await scheduled; },
    processNext: async () => false,
  });
  const running = run(authorized);
  assert.equal((await run(authorized)).status, 409);
  rejectSchedule(new Error('Database unavailable'));
  assert.equal((await running).status, 503);
  assert.deepEqual(await run(authorized), { status: 200, body: { processed: 0 } });
});
