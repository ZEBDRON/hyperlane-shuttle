const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { of, throwError, firstValueFrom } = require('rxjs');

class HttpClient {}
class HttpErrorResponse extends Error {
  constructor(status, code) { super('Request failed'); this.status = status; this.error = { code }; }
}
const baseToken = Symbol('api-base');
function createClient(http) {
  const filename = path.join(__dirname, '../../admin/src/app/admin-auth.ts');
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => {
    if (name === '@angular/core') return { Injectable: () => value => value, inject: token => token === HttpClient ? http : 'http://localhost:3000/api/v1' };
    if (name === '@angular/common/http') return { HttpClient, HttpErrorResponse };
    if (name === '@hyperlane-shuttle/shuttle-auth') return { HYPER_CORE_API_BASE: baseToken };
    if (name === 'rxjs') return { firstValueFrom };
    throw new Error(name);
  } });
  return new exports.AdminAuthClient();
}

test('admin client uses isolated URLs, shared CSRF bootstrap and credentialed requests', async () => {
  const reads = [], writes = [];
  const http = {
    get: (url, options) => { reads.push({ url, options }); return of(url.endsWith('/csrf') ? { csrfToken: 'bootstrap' } : { role: 'super_admin' }); },
    request: (method, url, options) => { writes.push({ method, url, options }); return of({ ok: true }); },
  };
  const client = createClient(http);
  assert.equal(client.authenticate, undefined);
  await Promise.all([client.write('/admin/bookings/1/status', {}, 'PATCH'), client.write('/admin/catalog/trips/1', {}, 'PUT')]);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].url, 'http://localhost:3000/api/v1/admin/auth/csrf');
  assert(writes.every(call => call.options.withCredentials && call.options.headers['X-CSRF-Token'] === 'bootstrap'));
  await client.me();
  assert.equal(reads[1].url, 'http://localhost:3000/api/v1/admin/auth/me');
  assert.equal(reads[1].options.withCredentials, true);
  await assert.rejects(client.write('/bookings/1/status', {}, 'PATCH'), /Admin API path required/);
});

test('Google login rotates CSRF token and logout invalidates the cached token', async () => {
  let reads = 0;
  const calls = [];
  const client = createClient({
    get: () => { reads++; return of({ csrfToken: 'bootstrap' }); },
    request: (method, url, options) => { calls.push({ url, options }); return of(url.endsWith('/google/callback') ? { profile: { role: 'super_admin' }, csrfToken: 'rotated' } : {}); },
  });
  assert.equal((await client.finishGoogle('code', 'state')).role, 'super_admin');
  await client.logout();
  assert.equal(calls[1].url, 'http://localhost:3000/api/v1/admin/auth/logout');
  assert.equal(calls[1].options.headers['X-CSRF-Token'], 'rotated');
  await client.write('/admin/catalog/trips/1', {}, 'PUT');
  assert.equal(reads, 2);
});

test('only pre-action CSRF_INVALID is retried, once with a fresh token', async () => {
  let reads = 0, writes = 0;
  const client = createClient({
    get: () => of({ csrfToken: `token-${++reads}` }),
    request: (_, __, options) => {
      writes++;
      if (writes === 1) return throwError(() => new HttpErrorResponse(403, 'CSRF_INVALID'));
      assert.equal(options.headers['X-CSRF-Token'], 'token-2');
      return of({ revision: 2 });
    },
  });
  assert.equal((await client.write('/admin/bookings/1/status', {}, 'PATCH')).revision, 2);
  assert.equal(writes, 2); assert.equal(reads, 2);
});

test('permission failures and conflicting writes are never retried', async () => {
  for (const [status, code] of [[403, 'FORBIDDEN'], [409, 'CONFLICT'], [500, 'FAILED']]) {
    let writes = 0;
    const client = createClient({ get: () => of({ csrfToken: 'token' }), request: () => { writes++; return throwError(() => new HttpErrorResponse(status, code)); } });
    await assert.rejects(client.write('/admin/bookings/1/status', {}, 'PATCH'), error => error.status === status);
    assert.equal(writes, 1);
  }
});

test('Google admin start and callback use CSRF, credentials and the rotated session token', async () => {
  const calls = [];
  const client = createClient({
    get: url => of(url.endsWith('/csrf') ? { csrfToken: 'bootstrap' } : { enabled: true }),
    request: (method, url, options) => { calls.push({ method, url, options }); return of(url.endsWith('/callback') ? { profile: { role: 'super_admin' }, csrfToken: 'google-rotated' } : { url: 'https://accounts.google.com/o/oauth2/v2/auth' }); },
  });
  assert.equal((await client.googleOptions()).enabled, true);
  await client.startGoogle();
  assert.equal((await client.finishGoogle('code', 'state')).role, 'super_admin');
  await client.write('/admin/bookings/1/status', {}, 'PATCH');
  assert(calls.every(call => call.options.withCredentials));
  assert.equal(calls[0].options.headers['X-CSRF-Token'], 'bootstrap');
  assert.equal(calls[1].options.body.code, 'code');
  assert.equal(calls[2].options.headers['X-CSRF-Token'], 'google-rotated');
});
