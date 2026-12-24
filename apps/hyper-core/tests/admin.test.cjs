// Run from the repository root: node --test apps/hyper-core/tests/admin.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
require('reflect-metadata');

// Compile actual source for Node's test runner; no build output or database is needed.
const root = path.resolve(__dirname, '../../..');
const oldTs = require.extensions['.ts'];
const oldResolve = Module._resolveFilename;
require.extensions['.ts'] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021,
      experimentalDecorators: true, emitDecoratorMetadata: true, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(result.outputText, filename);
};
Module._resolveFilename = function(name, ...args) {
  return oldResolve.call(this, name === '@hyperlane-shuttle/api-contracts'
    ? path.join(root, 'libs/api-contracts/src/index.ts') : name, ...args);
};
const load = name => require(path.join(__dirname, '../src/app', name + '.ts'));
const { AuthService } = load('modules/auth/auth.service');
const { DriverScheduleQuery, DriverTripsController } = load('modules/driver/driver-trips.controller');
const { addDriverServiceDays, driverServiceDate } = require(path.join(root, 'libs/api-contracts/src/driver-calendar.ts'));
const { AdminGoogleAuth, GoogleCallbackInput } = load('modules/admin/admin-google-auth');
const { AdminModule } = load('modules/admin/admin.module');
const { AdminAuthController } = load('modules/admin/admin-auth.controller');
const { AdminBookingsController } = load('modules/admin/admin-bookings.controller');
const { AdminBookingsService, bookingFilter } = load('modules/admin/admin-bookings.service');
const { AdminDashboardService } = load('modules/admin/admin-dashboard.service');
const { AdminCatalogController } = load('modules/admin/admin-catalog.controller');
const { AdminAccountsController } = load('modules/admin/admin-accounts.controller');
const { AdminAccountsService } = load('modules/admin/admin-accounts.service');
const { AdministratorQuery, CreateAdministratorInput, UpdateAdministratorInput } = load('modules/admin/admin-accounts.dto');
const { AdminDriversController, CreateDriverInput } = load('modules/admin/admin-drivers.controller');
const { AdminScopeQuery, AdminBookingsQuery } = load('modules/admin/admin.dto');
const { ADMIN_ROLES } = load('modules/admin/admin.roles');
const { RolesGuard, SessionGuard } = load('shared/http/security');
const { GuestBookingsController } = load('modules/payments/guest-bookings.controller');
const { BookingsService } = load('modules/bookings/bookings.service');
const { PaymentsService } = load('modules/payments/payments.service');
const { BookingWriteController } = load('modules/bookings/bookings.controller');
const { BookingAccess } = load('modules/auth/booking-access.controller');
const { Database } = load('shared/database/database.module');
const { StatusInput } = load('modules/bookings/booking.dto');
const { CatalogService } = load('modules/catalog/catalog.service');
const { CatalogRepository, CatalogResource } = load('modules/catalog/catalog.repository');
const { PublicCatalogController } = load('modules/catalog/catalog.controller');
const { CatalogQuery } = load('modules/catalog/catalog.dto');
const { TripStatusInput } = load('modules/catalog/catalog.dto');
const { TripImportInput } = load('modules/catalog/catalog.dto');
const { BookingPricing, localNow } = load('modules/bookings/booking-pricing');
const { KioskController } = load('modules/payments/kiosk.controller');
Module._resolveFilename = oldResolve;
if (oldTs) require.extensions['.ts'] = oldTs;
else delete require.extensions['.ts'];

const { hashSync } = require('bcryptjs');
const { Test } = require('@nestjs/testing');
const { ConfigService } = require('@nestjs/config');
const { DataSource } = require('typeorm');
const { Reflector } = require('@nestjs/core');
const { Global, Module: NestModule, ValidationPipe } = require('@nestjs/common');
const settings = { session: { secret: 'test-session-secret', name: 'test.sid', secure: false, sameSite: 'lax' }, otp: { ttl: 300, attempts: 5 } };
const config = { getOrThrow: name => settings[name], get: () => false };
const password = 'test-existing-password';
const account = { id: 12, role: 'super_admin', account_type: 'admin', full_name: 'Test Admin', email: 'admin@example.com',
  is_active: 1, password_hash: hashSync(password, 4).replace(/^\$2b\$/, '$2y$'), revision: null };
const request = () => {
  const calls = { regenerated: 0, saved: 0, destroyed: 0 };
  const req = { ip: '127.0.0.1', session: { cookie: new (require('express-session').Cookie)({ maxAge: 28800000 }), regenerate(done) { calls.regenerated++; done(); }, save(done) { calls.saved++; done(); }, destroy(done) { calls.destroyed++; done(); } } };
  return { req, calls };
};
function authFixture(user = account, attempts = 1, appEnv = 'development') {
  const queries = [];
  const db = { manager: {}, transaction: async fn => fn(db), query: async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('SELECT attempts')) return [{ attempts }];
    if (sql.includes('WHERE u.email=')) return user ? [user] : [];
    return [];
  } };
  return { service: new AuthService(db, { ...config, get: key => key === 'appEnv' ? appEnv : config.get(key) }, {}), queries };
}
const validation = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
const validate = (value, metatype) => validation.transform(value, { type: 'query', metatype });

function administratorFixture(environment = 'staging', onlyOne = false) {
  const state = { admins: [{ id: 1, role: 'super_admin', is_active: 1, email: 'owner@hyperlane.ca' }, ...(onlyOne ? [] : [{ id: 2, role: 'super_admin', is_active: 1, email: 'other@hyperlane.ca' }])], identities: [], drivers: [{ id: 9, is_active: 1 }], invalidated: [] };
  const queries = [];
  const tx = { query: async (sql, args = []) => {
    queries.push({ sql, args });
    if (sql.startsWith('SELECT id,role,is_active')) return state.admins.map(row => ({ ...row }));
    if (sql.startsWith('SELECT id,account_kind')) return state.identities.filter(row => row.email === args[0]);
    if (sql.startsWith('SELECT account_kind')) return state.identities.filter(row => String(row.id) === args[0]);
    if (sql.startsWith('INSERT INTO shuttle_account_identities')) { const id = state.identities.length + 10; state.identities.push({ id, email: args[0], account_kind: 'admin' }); return { insertId: id }; }
    if (sql.startsWith('INSERT INTO shuttle_admins')) { state.admins.push({ id: args[0], full_name: args[1], email: args[2], role: args[3], is_active: 1 }); return {}; }
    if (sql.startsWith('UPDATE shuttle_admins')) { Object.assign(state.admins.find(row => String(row.id) === args[2]), { role: args[0], is_active: args[1] }); return {}; }
    if (sql.startsWith('INSERT INTO hyper_core_auth_accounts')) { state.invalidated.push(args[0]); assert.equal(args[1].length, 16); return {}; }
    if (sql.startsWith('DELETE FROM hyper_core_otp_challenges')) return {};
    if (sql.startsWith('SELECT is_active FROM shuttle_drivers')) return state.drivers.filter(row => String(row.id) === args[0]);
    if (sql.startsWith('UPDATE shuttle_drivers')) { state.drivers.find(row => String(row.id) === args[1]).is_active = args[0]; return {}; }
    throw new Error('Unexpected SQL: ' + sql);
  } };
  const db = { transaction: async work => {
    const saved = structuredClone(state);
    try { return await work(tx); } catch (error) { Object.assign(state, saved); throw error; }
  } };
  return { state, queries, service: new AdminAccountsService(db, { get: () => environment }) };
}

test('administrator DTOs normalize names and emails and reject invalid roles, activation and unknown fields', async () => {
  const value = await validation.transform({ fullName: ' Naveen Mathew ', email: ' NAVEEN@HYPERLANE.CA ', role: 'super_admin' }, { type: 'body', metatype: CreateAdministratorInput });
  assert.equal(value.email, 'naveen@hyperlane.ca'); assert.equal(value.fullName, 'Naveen Mathew');
  for (const input of [{ ...value, role: 'customer' }, { ...value, email: 'not-email' }, { ...value, fullName: ' ' }, { ...value, password: 'ignored' }]) {
    await assert.rejects(validation.transform(input, { type: 'body', metatype: CreateAdministratorInput }), e => e.getStatus() === 400);
  }
  await assert.rejects(validation.transform({ role: 'dispatcher', active: 'false' }, { type: 'body', metatype: UpdateAdministratorInput }));
  await assert.rejects(validate({ active: 'yes' }, AdministratorQuery));
  for (const method of ['list', 'create', 'update', 'setActive']) {
    assert.equal(allowed(AdminAccountsController, method, 'super_admin'), true);
    for (const role of ['airport_admin', 'dispatcher', 'read_only', 'customer']) assert.equal(allowed(AdminAccountsController, method, role), false);
  }
});

test('administrator creation enforces hosted Google emails and never promotes a customer or exposes credentials', async () => {
  for (const environment of ['staging', 'production']) {
    const { service, state, queries } = administratorFixture(environment);
    const result = await service.create('1', { fullName: 'Naveen Mathew', email: 'NAVEEN@HYPERLANE.CA', role: 'super_admin' });
    assert.equal(result.email, 'naveen@hyperlane.ca'); assert.equal(result.role, 'super_admin'); assert.equal(result.active, true);
    assert.equal(result.password_hash, undefined); assert.equal(state.identities[0].account_kind, 'admin');
    assert(queries[0].sql.endsWith('ORDER BY id FOR UPDATE'));
    await assert.rejects(service.create('1', { fullName: 'Again', email: 'naveen@hyperlane.ca', role: 'read_only' }), e => e.getStatus() === 409);
    await service.create('1', { fullName: 'Sebin', email: 'sebinalb@gmail.com', role: 'super_admin' });
    for (const email of ['other@gmail.com', 'staff@sub.hyperlane.ca', 'staff@hyperlane.ca.evil.com']) {
      await assert.rejects(service.create('1', { fullName: 'No', email, role: 'dispatcher' }), e => e.getStatus() === 400);
    }
    state.identities.push({ id: 20, email: 'customer@hyperlane.ca', account_kind: 'user' });
    await assert.rejects(service.create('1', { fullName: 'Customer', email: 'customer@hyperlane.ca', role: 'super_admin' }), e => e.getStatus() === 409);
    assert(!state.admins.some(row => row.id === 20));
  }
  await administratorFixture('development').service.create('1', { fullName: 'Dev', email: 'dev@gmail.com', role: 'read_only' });
});

test('administrator changes revoke sessions, protect self and last superadmin, and recheck the acting role under lock', async () => {
  const { service, state } = administratorFixture();
  await service.update('1', '2', { role: 'dispatcher', active: true });
  assert.equal(state.admins[1].role, 'dispatcher'); assert.deepEqual(state.invalidated, ['2']);
  await service.update('1', '2', { role: 'dispatcher', active: true });
  assert.equal(state.invalidated.length, 1, 'No-op saves do not revoke sessions');
  await assert.rejects(service.update('1', '1', { role: 'read_only', active: true }), /At least one active superadmin/);
  await assert.rejects(service.setActive('1', '1', false), /At least one active superadmin/);
  await assert.rejects(service.update('2', '1', { role: 'read_only', active: true }), e => e.getStatus() === 403);
  await assert.rejects(service.update('1', '99', { role: 'read_only', active: true }), e => e.getStatus() === 404);
  const two = administratorFixture();
  await assert.rejects(two.service.update('1', '1', { role: 'dispatcher', active: true }), /own role or access/);
  await two.service.setActive('1', '2', false);
  await assert.rejects(two.service.setActive('2', '1', false), e => e.getStatus() === 403);
  assert.equal(two.state.admins[0].is_active, 1);
});

test('legacy activation preserves driver controls without bypassing administrator checks', async () => {
  const { service, state } = administratorFixture();
  state.identities.push({ id: 9, account_kind: 'driver' });
  await service.setActive('1', '9', false);
  assert.equal(state.drivers[0].is_active, 0); assert.deepEqual(state.invalidated, ['9']);
});

test('administrator directory paginates name/email searches without returning credential columns', async () => {
  const seen = [];
  const tx = { query: async (sql, params) => { seen.push({ sql, params }); return sql.includes('COUNT(*)') ? [{ total: '20' }] : [{ id: '2', fullName: 'Naveen', email: 'naveen@hyperlane.ca', role: 'super_admin', active: 1 }]; } };
  const service = new AdminAccountsService({ transaction: async (_, work) => work(tx) }, {});
  const query = await validate({ q: "%' OR 1=1 --", role: 'super_admin', active: 'true', page: '2' }, AdministratorQuery);
  const result = await service.list(query);
  assert.equal(result.total, 20); assert.equal(result.items[0].active, true);
  assert.deepEqual(seen[0].params, [query.q, 'super_admin', '1']);
  assert.deepEqual(seen[1].params, [query.q, 'super_admin', '1', 15, 15]);
  assert(seen.every(item => !item.sql.includes(query.q) && !item.sql.includes('password_hash')));
});

test('trip import validates nested rows and limits batches to 500; only admin writers can import', async () => {
  const row = { from_location_id: '2', to_location_id: '1', trip_date: '2030-01-15', departure_time: '07:30', fare_cents: 6500 };
  const input = await validation.transform({ trips: [row] }, { type: 'body', metatype: TripImportInput });
  assert.equal(input.trips[0].status, 'draft');
  for (const trips of [[], Array.from({ length: 501 }, () => row), [{ ...row, fare_cents: -1 }], [{ ...row, airport_id: '1' }]]) {
    await assert.rejects(validation.transform({ trips }, { type: 'body', metatype: TripImportInput }), e => e.getStatus() === 400);
  }
  assert.equal(allowed(AdminCatalogController, 'importTrips', 'dispatcher'), true);
  assert.equal(allowed(AdminCatalogController, 'importTrips', 'read_only'), false);
});

test('trip import commits the whole batch or rolls back existing and within-file duplicates and invalid rows', async () => {
  let committed = [], working = [], active = 1;
  const tx = { query: async (_, args) => working.filter(row => row.from_location_id === args[0] && row.to_location_id === args[1] && row.trip_date === args[2] && row.departure_time === args[3]) };
  const db = { transaction: async work => { working = [...committed]; const result = await work(tx); committed = working; return result; } };
  const repository = {
    find: async (_, resource, id) => resource === 'locations' ? { id, type: id === '1' ? 'airport' : 'city', active } : undefined,
    write: async (_, resource, values) => { working.push({ ...values }); return String(working.length); },
  };
  const service = new CatalogService(db, repository);
  const row = { from_location_id: '2', to_location_id: '1', trip_date: '2030-01-15', departure_time: '07:30', fare_cents: 6525, status: 'draft' };
  assert.deepEqual(await service.importTrips([row, { ...row, departure_time: '12:00' }]), { imported: 2, ids: ['1', '2'] });
  assert.equal(committed[0].fare, '65.25');
  await assert.rejects(service.importTrips([{ ...row, departure_time: '15:00' }, row]), /Trip 2: A trip already exists/);
  assert.equal(committed.length, 2);
  await assert.rejects(service.importTrips([{ ...row, departure_time: '16:00' }, { ...row, departure_time: '16:00' }]), /Trip 2/);
  assert.equal(committed.length, 2);
  active = 0;
  await assert.rejects(service.importTrips([{ ...row, departure_time: '17:00' }]), /active trip locations/);
  assert.equal(committed.length, 2);
});

test('trip and booking pagination default to 15 and trip filters are validated and bound before pagination', async () => {
  assert.equal((await validate({}, AdminBookingsQuery)).pageSize, 15);
  assert.equal((await validate({}, CatalogQuery)).pageSize, 15);
  for (const input of [{ status: 'invented' }, { assignment: 'driver_id' }, { q: 'x'.repeat(201) }, { pageSize: '101' }]) {
    await assert.rejects(validate(input, CatalogQuery), e => e.getStatus() === 400);
  }
  const query = await validate({ page: '2', trip_date: '2026-11-15', status: 'open', assignment: 'vehicle', q: " %' OR 1=1 -- " }, CatalogQuery);
  const seen = [];
  const repository = new CatalogRepository({ transaction: async (_, work) => work({ query: async (sql, params) => { seen.push({ sql, params }); return sql.startsWith('SELECT COUNT(*) AS total') ? [{ total: '31' }] : [{ id: '16' }]; } }) });
  const result = await repository.list(CatalogResource.Trips, query, false);
  assert.equal(result.total, 31); assert.equal(result.pageSize, 15);
  assert(seen.every(call => call.sql.includes('t.status=?') && call.sql.includes('t.vehicle_id IS NULL') && call.sql.includes('LOCATE(LOWER(?),')));
  assert(seen.every(call => !call.sql.includes(query.q)));
  assert.deepEqual(seen[0].params, ['2026-11-15', 'open', query.q]);
  assert.deepEqual(seen[1].params, ['2026-11-15', 'open', query.q, 15, 15]);
  assert(seen[1].sql.includes('t.trip_date,t.departure_time,t.id LIMIT ? OFFSET ?'));
});

test('inline trip status DTO validates states and rejects unrelated edits; only writers can use it', async () => {
  await validation.transform({ status: 'departed' }, { type: 'body', metatype: TripStatusInput });
  for (const input of [{}, { status: 'scheduled' }, { status: null }, { status: 'open', driver_id: '7' }]) {
    await assert.rejects(validation.transform(input, { type: 'body', metatype: TripStatusInput }), e => e.getStatus() === 400);
  }
  assert.equal(allowed(AdminCatalogController, 'status', 'dispatcher'), true);
  assert.equal(allowed(AdminCatalogController, 'status', 'read_only'), false);
});

test('inline trip status locks the trip, preserves other fields and enforces transitions and booked route rules', async () => {
  let trip = { id: '42', status: 'open' }, booked = false;
  const writes = [], reads = [];
  const tx = { query: async () => booked ? [{ id: 1 }] : [] };
  const repository = {
    find: async (_, resource, id, lock) => { reads.push({ resource, id, lock }); return trip; },
    write: async (_, resource, values, id) => writes.push({ resource, values, id }),
  };
  const service = new CatalogService({ transaction: async work => work(tx) }, repository);
  await service.setTripStatus('42', { status: 'departed' });
  assert.deepEqual(writes[0], { resource: 'trips', values: { status: 'departed' }, id: '42' });
  assert.equal(reads[0].lock, true);
  await assert.rejects(service.setTripStatus('42', { status: 'completed' }), /Invalid trip transition/);
  booked = true;
  await assert.rejects(service.setTripStatus('42', { status: 'draft' }), /bookings are attached/);
  booked = false;
  await service.setTripStatus('42', { status: 'draft' });
  trip = { id: '42', status: 'completed' };
  await assert.rejects(service.setTripStatus('42', { status: 'open' }), /Invalid trip transition/);
  trip = undefined;
  await assert.rejects(service.setTripStatus('42', { status: 'open' }), e => e.getStatus() === 404);
  assert.equal(writes.length, 2);
});

function allowed(controller, method, role) {
  return new RolesGuard(new Reflector()).canActivate({ getHandler: () => controller.prototype[method], getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ principal: { role } }) }) });
}

test('PHP-compatible customer login normalizes email, rotates session and returns no password hash', async () => {
  const { service, queries } = authFixture({ ...account, role: 'customer' });
  const { req, calls } = request();
  const result = await service.login(req, { email: ' ADMIN@EXAMPLE.COM ', password });
  assert.equal(result.profile.role, 'customer');
  assert.equal(result.profile.id, '12');
  assert.equal(result.profile.password_hash, undefined);
  assert.equal(result.csrfToken.length, 64);
  assert.equal(calls.regenerated, 1);
  assert.equal(calls.saved, 1);
  assert(queries.some(q => q.sql.includes('WHERE u.email=') && q.args[0] === 'admin@example.com'));
});

test('password login rejects every admin role even through the shared auth endpoint', async () => {
  for (const role of ADMIN_ROLES) {
    for (const roles of [undefined, ADMIN_ROLES]) {
      const { req, calls } = request();
      await assert.rejects(authFixture({ ...account, role }).service.login(req, { email: account.email, password }, roles), e => e.getStatus() === 401);
      assert.equal(calls.regenerated, 0);
      assert.equal(req.session.userId, undefined);
    }
  }
});

test('inactive, unknown, wrong-password and rate-limited logins fail without authenticating', async () => {
  for (const [user, value] of [[{ ...account, is_active: 0 }, password], [null, password], [account, 'wrong']]) {
    const { req, calls } = request();
    await assert.rejects(authFixture(user).service.login(req, { email: account.email, password: value }, ADMIN_ROLES), e => e.getStatus() === 401);
    assert.equal(calls.regenerated, 0);
  }
  await assert.rejects(authFixture(account, 61).service.login(request().req, { email: account.email, password }, ADMIN_ROLES), e => e.getStatus() === 429);
});

test('existing booking login remains available to customers', async () => {
  const result = await authFixture({ ...account, role: 'customer' }).service.login(request().req, { email: account.email, password });
  assert.equal(result.profile.role, 'customer');
});

test('guards allow admin reads, reject customer reads and restrict all writes', async () => {
  for (const role of ADMIN_ROLES) {
    assert.equal(allowed(AdminBookingsController, 'list', role), true);
    assert.equal(allowed(AdminCatalogController, 'list', role), true);
    assert.equal(allowed(AdminAuthController, 'me', role), true);
    assert.equal(allowed(AdminBookingsController, 'status', role), role !== 'read_only');
    assert.equal(allowed(AdminCatalogController, 'update', role), role !== 'read_only');
    assert.equal(allowed(AdminAccountsController, 'setActive', role), role === 'super_admin');
  }
  for (const role of ['customer', 'hotel', 'corporate', 'driver']) {
    assert.equal(allowed(AdminBookingsController, 'list', role), false);
    assert.equal(allowed(AdminCatalogController, 'list', role), false);
    assert.equal(allowed(AdminAuthController, 'me', role), false);
  }
  await assert.rejects(new SessionGuard({ principal: async () => null }).canActivate({ switchToHttp: () => ({ getRequest: () => ({}) }) }), e => e.getStatus() === 401);
});

test('validated filters reject unknown fields, malformed IDs, dates, services, statuses and pagination', async () => {
  const valid = await validate({ date: '2026-11-15', serviceMode: 'shuttle', q: ' Olivia ', page: '2', pageSize: '25' }, AdminBookingsQuery);
  assert.equal(valid.q, 'Olivia'); assert.equal(valid.page, 2); assert.equal(valid.pageSize, 25);
  for (const input of [{ page: 0 }, { page: 1001 }, { pageSize: 101 }, { cityId: '1 OR 1=1' }, { date: '2026-02-30' }, { date: '2026-11-15T12:00:00Z' }, { serviceMode: 'shared_shuttle' }, { serviceMode: 'private_charter' }, { status: 'invented' }, { sql: 'DROP TABLE' }, { q: 'a'.repeat(201) }]) {
    await assert.rejects(validate(input, AdminBookingsQuery), e => e.getStatus() === 400);
  }
  await assert.rejects(validate({ status: 'confirmed' }, AdminScopeQuery), e => e.getStatus() === 400);
  await assert.rejects(validate({ status: 'confirmed', reason: 'Reviewed' }, StatusInput), e => e.getStatus() === 400);
});

test('search filters bind SQL values and count and list share one transaction and scope', async () => {
  const query = Object.assign(new AdminBookingsQuery(), { date: '2026-11-15', serviceMode: 'shuttle', status: 'confirmed', cityId: '9', q: "%' OR 1=1 --", page: 2, pageSize: 10 });
  const filter = bookingFilter(query);
  assert(!filter.where.includes(query.q));
  assert.deepEqual(filter.params, [query.date, query.status, query.cityId, query.q]);
  const seen = [];
  const tx = { query: async (sql, params) => { seen.push({ sql, params }); return sql.includes('COUNT(*)') ? [{ total: '21' }] : [{ id: 3, passengerTotal: '2', revision: '4' }]; } };
  const db = { transaction: async (isolation, fn) => { assert.equal(isolation, 'REPEATABLE READ'); return fn(tx); } };
  const result = await new AdminBookingsService(db).list(query);
  assert.equal(result.total, 21); assert.equal(result.items[0].id, '3'); assert.equal(result.items[0].revision, 4);
  assert(seen.every(q => q.sql.includes(filter.where)));
  assert.deepEqual(seen[0].params, filter.params);
  assert.deepEqual(seen[1].params, [...filter.params, 10, 10]);
  assert(seen[1].sql.includes('t.trip_date'));
  assert(seen.every(q => q.sql.includes('JOIN shuttle_trips t ON t.id=b.trip_id') && !q.sql.includes('shuttle_private_charter_bookings')));
});

test('trip booking filter validates IDs and binds the exact trip in count and list queries', async () => {
  const query = await validate({ tripId: '42', page: '1', pageSize: '10' }, AdminBookingsQuery);
  for (const tripId of ['0', '-1', '42 OR 1=1', '1.5', '']) {
    await assert.rejects(validate({ tripId }, AdminBookingsQuery), e => e.getStatus() === 400);
  }
  const seen = [];
  const tx = { query: async (sql, params) => { seen.push({ sql, params }); return sql.startsWith('SELECT COUNT(*)') ? [{ total: 0 }] : []; } };
  await new AdminBookingsService({ transaction: async (_, work) => work(tx) }).list(query);
  assert(seen.every(call => call.sql.includes('b.trip_id=?')));
  assert.deepEqual(seen[0].params, ['42']);
  assert.deepEqual(seen[1].params, ['42', 10, 0]);
});

test('admin trip catalog exposes numeric booking totals for all statuses without exposing them publicly', async () => {
  const seen = [];
  const tx = { query: async sql => { seen.push(sql); return sql.startsWith('SELECT COUNT(*) AS total') ? [{ total: 2 }] : [{ id: 42, booking_count: '3' }, { id: 43, booking_count: '0' }]; } };
  const repository = new CatalogRepository({ transaction: async (_, work) => work(tx) });
  const result = await repository.list(CatalogResource.Trips, new CatalogQuery(), false);
  assert.equal(result.items[0].booking_count, 3);
  assert.equal(result.items[1].booking_count, 0);
  assert(seen[1].includes('(SELECT COUNT(*) FROM shuttle_bookings trip_bookings WHERE trip_bookings.trip_id=t.id) AS booking_count'));
  seen.length = 0;
  await repository.list(CatalogResource.Trips, new CatalogQuery(), true);
  assert(!seen[1].includes('AS booking_count'));
});

test('booking details use shuttle data and status writes delegate the revision and audit reason', async () => {
  let forwarded;
  const booking = { serviceMode: 'shuttle', tripDate: '2026-11-15', departureTime: '10:30:00', pickupName: 'Airport', dropoffName: 'Hotel' };
  const controller = new AdminBookingsController({}, { detail: async () => booking }, { status: (...args) => { forwarded = args; return { revision: 5 }; } });
  const req = { principal: { id: '12', role: 'dispatcher' } };
  assert.deepEqual(await controller.detail(req, '3'), booking);
  await assert.rejects(controller.detail(req, 'HL-42'), e => e.getStatus() === 404);
  const input = { status: 'confirmed', revision: 4, reason: 'Reviewed with dispatch' };
  assert.equal(controller.status(req, '3', input).revision, 5);
  assert.deepEqual(forwarded, [req.principal, '3', input]);
});

test('dashboard uses one snapshot and Vancouver service date, summaries and unassigned counts', async () => {
  const queries = [];
  const tx = { query: async (sql, params) => { queries.push({ sql, params }); return [
    { id: '1', driver_id: null, vehicle_id: '2' }, { id: '2', driver_id: '0', vehicle_id: null }, { id: '3', driver_id: '3', vehicle_id: '0' },
  ]; } };
  const db = { transaction: async (isolation, fn) => { assert.equal(isolation, 'REPEATABLE READ'); return fn(tx); } };
  const overview = { statuses: [{ status: 'pending_confirmation', count: 7 }, { status: 'confirmed', count: 18 }], passengers: 24, upcomingBookings: [] };
  const service = new AdminDashboardService(db, { overview: async (manager, query, date) => { assert.equal(manager, tx); assert.equal(date, query.date); return overview; } });
  const result = await service.dashboard({ date: '2026-11-15', serviceMode: 'shuttle' });
  assert.equal(result.timeZone, 'America/Vancouver');
  assert.deepEqual(result.summary, { pendingConfirmation: 7, confirmed: 18, trips: 3, passengers: 24 });
  assert.deepEqual(result.attention, { pendingConfirmation: 7, missingDrivers: 2, missingVehicles: 2 });
  assert.deepEqual(queries[0].params, ['2026-11-15']);
  assert(queries[0].sql.includes("t.status IN ('open','departed','completed')"));
});

test('driver directory paginates without exposing credentials', async () => {
  const seen = [];
  const tx = { query: async (sql, params) => { seen.push({ sql, params }); return sql.includes('COUNT(*)') ? [{ total: '1' }] : [{ id: '8', fullName: 'Driver', active: 1 }]; } };
  const result = await new AdminDriversController({ transaction: async (_, fn) => fn(tx) }).list({ page: 2, pageSize: 20 });
  assert.deepEqual(seen[1].params, [20, 20]);
  assert(!seen[1].sql.includes('password')); assert.equal(result.items[0].active, true);
});

test('AdminModule resolves Nest dependencies and registers each admin route once while retaining booking routes', async () => {
  const db = { query: async () => [], transaction: async () => [] };
  class FakeInfrastructure {}
  Global()(FakeInfrastructure);
  NestModule({ providers: [{ provide: DataSource, useValue: db }, { provide: Database, useValue: {} }, { provide: ConfigService, useValue: config }],
    exports: [DataSource, Database, ConfigService] })(FakeInfrastructure);
  const module = await Test.createTestingModule({ imports: [FakeInfrastructure, AdminModule] }).compile();
  const app = module.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1');
  try {
    await app.init();
    const express = app.getHttpAdapter().getInstance();
    const routes = (express.router?.stack ?? express._router.stack).filter(layer => layer.route).map(layer => ({ path: layer.route.path, methods: Object.keys(layer.route.methods) }));
    assert(!routes.some(r => r.path === '/api/v1/admin/auth/login'));
    for (const [method, route] of [['get', '/admin/auth/csrf'], ['get', '/admin/auth/me'], ['post', '/admin/auth/logout'], ['get', '/admin/bookings'], ['get', '/admin/bookings/:id'], ['patch', '/admin/bookings/:id/status'], ['get', '/admin/dashboard'], ['get', '/admin/catalog/:resource'], ['post', '/admin/catalog/:resource'], ['put', '/admin/catalog/:resource/:id'], ['patch', '/admin/catalog/trips/:id/status'], ['put', '/admin/accounts/:id/active'], ['get', '/admin/drivers'], ['post', '/auth/login'], ['get', '/bookings'], ['get', '/catalog/:resource']]) {
      assert.equal(routes.filter(r => r.path === '/api/v1' + route && r.methods.includes(method)).length, 1, `${method} ${route}`);
    }
  } finally { await app.close(); }
});

const tripInput = { from_location_id: '1', to_location_id: '9', trip_date: '2030-11-15', departure_time: '08:30', fare_cents: 7599, status: 'open' };
function tripFixture(existing, booked = false) {
  const writes = [], reads = [];
  const tx = { query: async sql => sql.includes('SELECT id FROM shuttle_bookings') ? (booked ? [{ id: 1 }] : []) : [{ reserved: 0 }] };
  const repository = {
    find: async (_, resource, id) => {
      reads.push(resource);
      if (resource === 'locations') {
        const type = { '1': 'airport', '2': 'airport', '7': 'airport', '8': 'city', '9': 'city' }[id];
        return type ? { id, type } : undefined;
      }
      return resource === 'trips' ? existing || { id, ...tripInput } : { id };
    },
    write: async (_, resource, values) => { writes.push({ resource, values }); return '7'; },
    present: value => value,
  };
  return { service: new CatalogService({ transaction: async fn => fn(tx) }, repository), writes, reads };
}
test('trip creation accepts direct locations in both directions with no route catalog prerequisite', async () => {
  for (const direction of ['airport_to_city', 'city_to_airport']) {
    const { service, writes, reads } = tripFixture();
    await service.save(CatalogResource.Trips, direction === 'airport_to_city' ? tripInput : { ...tripInput, from_location_id: '9', to_location_id: '1' });
    assert.deepEqual(reads, ['locations', 'locations', 'trips']);
    const values = writes[0].values;
    assert.equal(values.from_type, undefined);
    assert.equal(values.to_type, undefined);
    assert.equal(values.city_id, undefined);
    assert.equal(values.direction, undefined);
    assert.equal(values.from_location_id, direction === 'airport_to_city' ? '1' : '9');
    assert.equal(values.to_location_id, direction === 'airport_to_city' ? '9' : '1');
    assert.equal(values.fare, '75.99');
    assert.equal(values.route_id, undefined);
    assert.equal(values.airport_id, undefined, 'Generated columns must not be written');
  }
  const { service, writes } = tripFixture();
  for (const body of [{ ...tripInput, seat_capacity: 12 }, { ...tripInput, route_id: '1' }, { ...tripInput, from_location_id: undefined }, { ...tripInput, from_type: 'invalid' }, { ...tripInput, to_type: 'airport' }, { ...tripInput, airport_id: '1' }]) {
    await assert.rejects(service.save(CatalogResource.Trips, body), e => e.getStatus() === 400);
  }
  assert.equal(writes.length, 0);
});
test('trip edits preserve endpoints once bookings exist while allowing ordinary updates', async () => {
  const { service, writes } = tripFixture({ id: 7, ...tripInput }, true);
  for (const changes of [{ to_location_id: '8' }, { from_location_id: '2' }, { from_location_id: '9', to_location_id: '1' }]) {
    await assert.rejects(service.save(CatalogResource.Trips, { ...tripInput, ...changes }, '7'), e => e.getStatus() === 409);
  }
  await service.save(CatalogResource.Trips, { ...tripInput, fare_cents: 8000 }, '7');
  assert.equal(writes.length, 1); assert.equal(writes[0].values.fare, '80.00');
});
test('public schedules require direct location filters and query active locations without routes', async () => {
  const seen = [];
  const tx = { query: async (sql, args) => { seen.push({ sql, args }); return sql.includes('COUNT(*)') ? [{ total: 0 }] : []; } };
  const repository = new CatalogRepository({ transaction: async (_, fn) => fn(tx) });
  const controller = new PublicCatalogController(repository, {});
  const query = Object.assign(new CatalogQuery(), { from_location_id: '9', to_location_id: '1', trip_date: '2030-11-15' });
  await controller.list(CatalogResource.Trips, query);
  assert.deepEqual(seen[1].args.slice(0, 3), ['9', '1', '2030-11-15']);
  assert(seen.every(({ sql }) => !sql.includes('shuttle_routes') && sql.includes('shuttle_locations') && sql.includes('trip_from.id=t.from_location_id') && sql.includes('trip_to.id=t.to_location_id') && !/t\.(from_type|to_type|city_id|direction)\b/.test(sql)));
  assert.throws(() => controller.list(CatalogResource.Trips, new CatalogQuery()), e => e.getStatus() === 400);
});
test('pricing validates pickup and dropoff against the trip endpoints directly', async () => {
  const seen = [];
  const tx = { query: async (sql, args) => { seen.push({ sql, args }); return [{ id: 1 }]; } };
  const pricing = new BookingPricing();
  await pricing.stop(tx, { from_type: 'city', from_location_id: 9, to_type: 'airport', to_location_id: 1 }, 'from', { pointId: '4' });
  await pricing.stop(tx, { from_type: 'city', from_location_id: 9, to_type: 'airport', to_location_id: 1 }, 'to', { pointId: '5' });
  assert(seen[0].sql.includes('location_id=?')); assert.deepEqual(seen[0].args, ['4', 9]);
  assert(seen[1].sql.includes('location_id=?')); assert.deepEqual(seen[1].args, ['5', 1]);
});

test('custom stops charge the advertised $20 in either city and direction', async () => {
  const pricing = new BookingPricing();
  for (const city of ['Kitimat', 'Prince Rupert']) {
    const tx = { query: async () => [{ id: 2, name: city }] };
    for (const side of ['from', 'to']) {
      const trip = side === 'from'
        ? { from_type: 'city', from_location_id: 2, to_type: 'airport', to_location_id: 1 }
        : { from_type: 'airport', from_location_id: 1, to_type: 'city', to_location_id: 2 };
      assert.equal(await pricing.stop(tx, trip, side, { address: { city } }), 2000);
      assert.equal(await pricing.stop(tx, trip, side, { pointId: '4' }), 0);
      await assert.rejects(pricing.stop(tx, trip, side === 'from' ? 'to' : 'from', { address: { city } }), e => e.getStatus() === 400);
    }
  }
});

test('location writes include precise map reference and reject removed metadata', async () => {
  const { service, writes } = tripFixture();
  await service.save(CatalogResource.Airports, { name: 'Terrace Airport', active: true, map: { placeId: 'test-place' } });
  assert.deepEqual(writes[0].values, { type: 'airport', name: 'Terrace Airport', active: 1, google_place_id: 'test-place', latitude: null, longitude: null, google_coordinates_expires_at: null });
  await service.save(CatalogResource.Cities, { name: 'Kitimat', active: true, map: { placeId: 'test-place' } });
  assert.deepEqual(writes[2].values, { type: 'city', name: 'Kitimat', active: 1, google_place_id: 'test-place', latitude: null, longitude: null, google_coordinates_expires_at: null });
  for (const resource of [CatalogResource.Airports, CatalogResource.Cities]) {
    for (const metadata of [{ code: 'YXT' }, { region_name: 'BC' }, { airport_id: '1' }]) {
      await assert.rejects(service.save(resource, { name: 'Test', active: true, ...metadata }), e => e.getStatus() === 400);
    }
  }
});
test('kiosk eligibility derives airport and city endpoints from trips without airport associations', async () => {
  const seen = [];
  const db = { query: async (sql, args) => { seen.push({ sql, args }); return []; } };
  const controller = new KioskController(db, config, {}, {}, {});
  controller.requireActive = () => undefined;
  await controller.catalog({});
  await controller.schedule({}, '2030-11-15');
  const pricing = new BookingPricing();
  await assert.rejects(pricing.requireKioskTrip(db, '1'), e => e.getStatus() === 400);
  for (const { sql } of seen) {
    assert(!sql.includes('airport_id'));
    assert(sql.includes('t.from_location_id') && sql.includes('t.to_location_id'));
    assert(sql.includes("'kitimat','prince rupert'"));
    assert(!sql.includes('a.code'));
  }
});

test('unified locations preserve type, reject airport associations and create an airport pickup point', async () => {
  const { service, writes } = tripFixture();
  await service.save(CatalogResource.Locations, { type: 'airport', name: 'Terrace', active: true, map: { placeId: 'test-place' } });
  assert.equal(writes[0].resource, 'locations');
  assert.deepEqual(writes[1].values, { location_id: '7', name: 'Terrace', is_default: 1, active: 1, google_place_id: 'test-place', latitude: null, longitude: null });
  await service.save(CatalogResource.Locations, { type: 'city', name: 'Kitimat', active: true, map: { placeId: 'test-place' } });
  assert.equal(writes.length, 3);
  await assert.rejects(service.save(CatalogResource.Locations, { type: 'airport', name: 'Terrace', airport_id: '7', active: true }), e => e.getStatus() === 400);
  await assert.rejects(service.save(CatalogResource.Locations, { type: 'village', name: 'Test', active: true }), e => e.getStatus() === 400);
  await assert.rejects(service.save(CatalogResource.Locations, { type: 'city', name: 'Test', active: true }, '7'), e => e.getStatus() === 409);
});
test('airport and city catalog aliases filter the same table by type for reads and locks', async () => {
  const seen = [];
  const tx = { query: async sql => { seen.push(sql); return sql.includes('COUNT(*)') ? [{ total: 0 }] : []; } };
  const repository = new CatalogRepository({ transaction: async (_, fn) => fn(tx) });
  for (const resource of [CatalogResource.Airports, CatalogResource.Cities]) {
    const type = resource === 'airports' ? 'airport' : 'city';
    await repository.list(resource, new CatalogQuery(), true);
    await repository.find(tx, resource, '1', true);
    assert(seen.splice(0).every(sql => sql.includes('shuttle_locations') && sql.includes("type='" + type + "'")));
  }
});

test('booking reads operate without charter tables and retain the real booking revision', async () => {
  const seen = [];
  const tx = { query: async sql => {
    seen.push(sql);
    if (sql.includes('information_schema.COLUMNS')) return [{ columns_found: 1 }];
    if (sql.includes('shuttle_booking_passengers')) return [];
    if (sql.includes('COUNT(*) AS total')) return [{ total: 1 }];
    return [{ id: 1, revision: 9, serviceMode: 'shuttle' }];
  } };
  const access = new BookingAccess({ transaction: async (_, fn) => fn(tx), query: tx.query });
  const user = { id: '12', role: 'customer' };
  const detail = await access.detail(user, '1');
  assert.equal(detail.revision, 9);
  await access.list(user, { page: 1, pageSize: 10 });
  await access.dashboard(user);
  assert(seen.every(sql => !sql.includes('shuttle_private_charter_bookings')));
  assert(seen.filter(sql => sql.includes('FROM shuttle_bookings')).every(sql => sql.includes('JOIN shuttle_trips t ON t.id=b.trip_id')));
  assert.equal(BookingWriteController.prototype.charter, undefined);
});

test('retired service bookings are excluded from cancellation and mutation lookups', async () => {
  const queries = [];
  const tx = { query: async sql => { queries.push(sql); return []; } };
  const service = new BookingsService({ transaction: async (_, fn) => fn(tx) }, { get: () => true }, {});
  await assert.rejects(service.cancellationBooking(tx, { id: '1', role: 'customer' }, '2', 0), e => e.getStatus() === 404);
  await assert.rejects(service.status({ id: '1', role: 'dispatcher' }, '2', { revision: 0, status: 'confirmed', reason: 'Test' }), e => e.getStatus() === 404);
  assert.equal(queries.length, 2);
  assert(queries.every(sql => sql.includes('trip_id IS NOT NULL')));
});

test('booking reservation writes the simplified columns and keeps insert values aligned', async () => {
  const queries = [];
  const tx = { query: async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('SELECT account_type,is_active')) return [{ account_type: 'individual', is_active: 1 }];
    return { insertId: 42 };
  } };
  const quote = { passengerTotal: 1, totalCents: 1050, subtotalCents: 1000, discountCents: 0, customFeeCents: 0, promoCode: null };
  const pricing = { lockTrips: async () => undefined, quote: async () => quote, snapshot: async () => null };
  const service = new BookingsService({}, { get: () => false }, pricing);
  await service.reserve(tx, '1', '1', { serviceMode: 'shuttle', tripId: '7', pickup: { pointId: '2' }, dropoff: { pointId: '3' }, passengerCount: 1, travellers: [{ fullName: 'Test' }], booker: { name: 'Test', email: 'test@example.invalid', phone: '+15555550100' }, childSafetyAgreed: false, paymentMethod: 'manual' }, 'public');
  const insert = queries.find(query => query.sql.includes('INSERT INTO shuttle_bookings'));
  const columns = insert.sql.match(/shuttle_bookings\s*\(([^)]+)\)/)[1].split(',').map(column => column.trim());
  assert.equal(columns.length, insert.args.length);
  assert.equal((insert.sql.match(/\?/g) || []).length, insert.args.length);
  assert.equal(insert.args[columns.indexOf('trip_id')], '7');
  assert.equal(insert.args[columns.indexOf('booker_email')], 'test@example.invalid');
  for (const field of ['service_mode', 'alt_phone', 'address']) assert(!columns.includes(field));
});

test('existing global session IDs resolve to each concrete account table', async () => {
  for (const [kind, role, table] of [['user','customer','shuttle_users'], ['driver','driver','shuttle_drivers'], ['admin','super_admin','shuttle_admins']]) {
    const user = { ...account, role };
    const queries = [];
    const manager = { query: async sql => { queries.push(sql); return sql.includes('SELECT account_kind') ? [{ account_kind: kind }] : [user]; } };
    const service = new AuthService({ manager }, config, {});
    const req = { session: { userId: String(user.id), authVersion: service.version(user) } };
    const result = await service.principal(req);
    assert.equal(result.role, role); assert.equal(result.id, String(user.id));
    assert(queries.some(sql => sql.includes('FROM ' + table + ' u')));
    assert.equal(result.password_hash, undefined);
  }
});

test('profile updates and account activation use the concrete staff table and lock the global identity', async () => {
  for (const [kind, role, table] of [['driver','driver','shuttle_drivers'], ['admin','super_admin','shuttle_admins']]) {
    const queries = [];
    const user = { ...account, role };
    const query = async (sql, args) => {
      queries.push({ sql, args });
      if (sql.includes('SELECT account_kind')) return [{ account_kind: kind }];
      if (sql.startsWith('SELECT')) return [user];
      return { affectedRows: 1 };
    };
    const db = { query, manager: { query }, transaction: async work => work({ query }) };
    const service = new AuthService(db, config, {});
    await service.updateProfile('12', { fullName: 'Updated Name' });
    await service.setActive('1', '12', false);
    assert(queries.some(call => call.sql.includes('UPDATE ' + table + ' SET full_name=')));
    assert(queries.some(call => call.sql.includes('UPDATE ' + table + ' SET is_active=')));
    assert(queries.some(call => call.sql.includes('SELECT account_kind') && call.sql.includes('FOR UPDATE')));
    assert(queries.some(call => call.sql.includes('INSERT INTO hyper_core_auth_accounts')));
  }
});

test('new customer registration allocates a global ID before inserting the customer profile', async () => {
  const queries = [];
  const db = { transaction: async work => work(db), query: async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
    if (sql.includes('INSERT INTO shuttle_account_identities')) return { insertId: 101 };
    return [];
  } };
  const service = new AuthService(db, config, {});
  await service.register({ email: 'new@example.com', phone: '+16045550123', fullName: 'New Customer', password: 'customer-password-123' }, '127.0.0.1');
  const profileInsert = queries.find(call => call.sql.includes('INSERT INTO shuttle_users'));
  assert.equal(profileInsert.args[0], 101);
  assert(queries.findIndex(call => call.sql.includes('INSERT INTO shuttle_account_identities')) < queries.indexOf(profileInsert));
});

test('admin projections and ORM metadata use only minimal account storage', () => {
  const { accountProjection, ACCOUNT_SOURCE } = load('modules/auth/account-store');
  const { adminEntity } = load('modules/auth/staff.entity');
  const projection = accountProjection('admin');
  assert(projection.includes("'admin' AS account_type"));
  for (const field of ['company_name','phone','alt_phone','address']) assert(projection.includes('NULL AS ' + field));
  assert(projection.includes('0 AS email_verified'));
  assert(ACCOUNT_SOURCE.includes('FROM shuttle_admins'));
  assert.deepEqual(Object.keys(adminEntity.options.columns).sort(), ['id','account_kind','role','full_name','email','password_hash','is_active','created_at','updated_at'].sort());
});

test('admin password changes and deactivation never reference removed legacy OTP fields', async () => {
  const queries = [];
  const query = async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
    if (sql.includes('SELECT account_kind')) return [{ account_kind: 'admin' }];
    if (sql.startsWith('SELECT')) return [{ ...account }];
    return { affectedRows: 1 };
  };
  const db = { query, manager: { query }, transaction: async work => work({ query }) };
  const service = new AuthService(db, config, {});
  await service.changePassword(request().req, '12', { currentPassword: password, newPassword: 'new-admin-password-123' });
  await service.setActive('1', '12', false);
  const writes = queries.filter(call => call.sql.includes('UPDATE shuttle_admins'));
  assert.equal(writes.length, 2);
  assert(writes.every(call => !/otp_code|otp_channel|otp_expires_at/.test(call.sql)));
  assert.equal(service.otpAllowed({ ...account, email_verified: 1, phone_verified: 1 }, 'email'), false);
  assert.equal(service.otpAllowed({ ...account, role: 'driver', email_verified: 1 }, 'email'), true);
});

test('admin profiles reject unsupported contact changes without writing to removed columns', async () => {
  const writes = [];
  const query = async sql => {
    if (sql.includes('SELECT account_kind')) return [{ account_kind: 'admin' }];
    if (sql.startsWith('SELECT')) return [{ ...account }];
    writes.push(sql); return { affectedRows: 1 };
  };
  const service = new AuthService({ query, manager: { query } }, config, {});
  await assert.rejects(service.updateProfile('12', { fullName: 'Admin', companyName: 'Unsupported' }), error => error.getStatus() === 400);
  assert.equal(writes.length, 0);
  await service.updateProfile('12', { fullName: 'Admin' });
  assert.equal(writes.length, 1);
  assert(!/company_name|address|alt_phone/.test(writes[0]));
});

test('driver and customer storage contains only fields required by their flows', () => {
  const { driverEntity } = load('modules/auth/staff.entity');
  const { userEntity } = load('modules/auth/user.entity');
  const { accountProjection } = load('modules/auth/account-store');
  assert.deepEqual(Object.keys(driverEntity.options.columns).sort(), ['id','account_kind','full_name','email','phone','alt_phone','password_hash','phone_verified','email_verified','is_active','created_at','updated_at'].sort());
  assert.equal(Object.keys(userEntity.options.columns).length, 16);
  for (const field of ['company_name','role','phone','alt_phone','address','phone_verified','email_verified','password_hash']) assert(userEntity.options.columns[field]);
  for (const field of ['otp_code','otp_channel','otp_expires_at']) assert.equal(userEntity.options.columns[field], undefined);
  const projection = accountProjection('driver');
  assert(projection.includes("'driver' AS role")); assert(projection.includes("'individual' AS account_type"));
  assert(projection.includes('NULL AS company_name')); assert(projection.includes('NULL AS address'));
  assert(projection.includes('phone,alt_phone')); assert(projection.includes('email_verified,phone_verified'));
});

test('driver profile updates preserve alternate phone support and reject removed fields', async () => {
  const writes = [];
  const query = async (sql, args) => {
    if (sql.includes('SELECT account_kind')) return [{ account_kind: 'driver' }];
    if (sql.startsWith('SELECT')) return [{ ...account, role: 'driver' }];
    writes.push({ sql, args }); return { affectedRows: 1 };
  };
  const service = new AuthService({ query, manager: { query } }, config, {});
  await assert.rejects(service.updateProfile('12', { fullName: 'Driver', address: 'Removed' }), error => error.getStatus() === 400);
  await assert.rejects(service.updateProfile('12', { fullName: 'Driver', companyName: 'Removed' }), error => error.getStatus() === 400);
  assert.equal(writes.length, 0);
  await service.updateProfile('12', { fullName: 'Driver', altPhone: '+16045550123' });
  assert(writes[0].sql.includes('UPDATE shuttle_drivers SET full_name=?,alt_phone=?'));
  assert.equal(writes[0].args[1], '+16045550123');
  assert(!/company_name|address/.test(writes[0].sql));
});

test('customer and driver password/activation updates clear modern OTP state without legacy columns', async () => {
  for (const [kind, role, table] of [['user','customer','shuttle_users'],['driver','driver','shuttle_drivers']]) {
    const calls = [];
    const query = async (sql, args) => {
      calls.push({ sql, args });
      if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
      if (sql.includes('SELECT account_kind')) return [{ account_kind: kind }];
      if (sql.startsWith('SELECT')) return [{ ...account, role }];
      return { affectedRows: 1 };
    };
    const db = { query, manager: { query }, transaction: async work => work({ query }) };
    const service = new AuthService(db, config, {});
    await service.changePassword(request().req, '12', { currentPassword: password, newPassword: 'updated-password-123' });
    await service.setActive('1', '12', false);
    const updates = calls.filter(call => call.sql.includes('UPDATE ' + table));
    assert.equal(updates.length, 2); assert(updates.every(call => !/otp_code|otp_channel|otp_expires_at/.test(call.sql)));
    assert.equal(calls.filter(call => call.sql.includes('DELETE FROM hyper_core_otp_challenges WHERE user_id=?')).length, 2);
    assert.equal(service.otpAllowed({ ...account, role, phone_verified: 1 }, 'phone'), true);
  }
});

test('customer business and address fields remain writable', async () => {
  const writes = [];
  const query = async (sql, args) => {
    if (sql.includes('SELECT account_kind')) return [{ account_kind: 'user' }];
    if (sql.startsWith('SELECT')) return [{ ...account, role: 'hotel', account_type: 'hotel' }];
    writes.push({ sql, args }); return { affectedRows: 1 };
  };
  const service = new AuthService({ query, manager: { query } }, config, {});
  await service.updateProfile('12', { fullName: 'Hotel', companyName: 'Hotel Company', address: 'Main St', altPhone: '+16045550123' });
  assert.equal(writes.length, 1); assert(writes[0].sql.includes('company_name=?,address=?,alt_phone=?'));
  assert.deepEqual(writes[0].args, ['Hotel','Hotel Company','Main St','+16045550123','12']);
});

test('kiosk catalogs preserve multiple airport trip pairs and expose typed stop locations', async () => {
  const seen = [];
  const db = { query: async (sql, args) => {
    seen.push({ sql, args });
    return sql.includes('p.location_id')
      ? [{ id: 7, locationId: 1, pointType: 'airport' }, { id: 8, locationId: 9, pointType: 'city' }]
      : [{ fromLocationId: 1, toLocationId: 9, airport: 'Terrace', city: 'Kitimat' }, { fromLocationId: 2, toLocationId: 9, airport: 'Other airport', city: 'Kitimat' }];
  } };
  const controller = new KioskController(db, config, {}, {}, {});
  controller.requireActive = () => undefined;
  const result = await controller.catalog({});
  assert.deepEqual(result.destinations.map(row => [row.fromLocationId, row.toLocationId]), [['1', '9'], ['2', '9']]);
  assert.deepEqual(result.stops.map(row => [row.id, row.locationId, row.pointType]), [['7', '1', 'airport'], ['8', '9', 'city']]);
  for (const { sql, args } of seen) {
    assert(sql.includes("t.status='open'"));
    assert(sql.includes('COALESCE(t.estimated_departure_at,TIMESTAMP(t.trip_date,t.departure_time))>?'));
    assert(!sql.includes('booking_cutoff_minutes'));
    assert.equal(args.length, 1);
    assert.match(args[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  }
});

test('saved passenger contacts are unchanged while booking travellers accept names and optional phone numbers', async () => {
  const { SavedPassengerInput, TravellerInput } = load('modules/bookings/booking.dto');
  const validation = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const person = { fullName: 'Alex Morgan', phone: '+16045550123' };
  await validation.transform(person, { type: 'body', metatype: SavedPassengerInput });
  await assert.rejects(validation.transform({ ...person, notes: 'Old saved note' }, { type: 'body', metatype: SavedPassengerInput }), e => e.getStatus() === 400);
  const traveller = await validation.transform({ fullName: person.fullName }, { type: 'body', metatype: TravellerInput });
  assert.equal(traveller.fullName, person.fullName);
  await assert.rejects(validation.transform({ fullName: person.fullName, age: 8 }, { type: 'body', metatype: TravellerInput }), e => e.getStatus() === 400);
  assert.equal((await validation.transform(person, { type: 'body', metatype: TravellerInput })).phone, person.phone);
  await assert.rejects(validation.transform({ fullName: person.fullName, notes: 'Removed' }, { type: 'body', metatype: TravellerInput }), e => e.getStatus() === 400);
});

test('complete checkout payload accepts phone numbers for the lead and additional passengers', async () => {
  const { CreateBookingInput } = load('modules/bookings/booking.dto');
  const validation = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const payload = {
    serviceMode:'shuttle', tripId:'1', passengerCount:2,
    pickup:{pointId:'1'}, dropoff:{pointId:'2'},
    booker:{name:'Lead Passenger',email:'lead@example.invalid',phone:'+16045550123'},
    travellers:[{fullName:'Lead Passenger',phone:'+16045550123'},{fullName:'Additional Passenger',phone:'+919562661412'}],
    childSafetyAgreed:false,paymentMethod:'card',quotedTotalCents:10500,
  };
  const result=await validation.transform(payload,{type:'body',metatype:CreateBookingInput});
  assert.deepEqual(result.travellers.map(passenger=>passenger.phone),['+16045550123','+919562661412']);
  await assert.rejects(validation.transform({...payload,travellers:[{...payload.travellers[0],age:30},payload.travellers[1]]},
    {type:'body',metatype:CreateBookingInput}),e=>e.getStatus()===400);
});

test('trip creation rejects identical, unknown and same-type location pairs', async () => {
  for (const endpoints of [{ from_location_id: '1', to_location_id: '1' }, { from_location_id: '999', to_location_id: '9' }, { from_location_id: '1', to_location_id: '2' }, { from_location_id: '9', to_location_id: '8' }]) {
    const { service, writes } = tripFixture();
    await assert.rejects(service.save(CatalogResource.Trips, { ...tripInput, ...endpoints }), e => e.getStatus() === 400);
    assert.equal(writes.length, 0);
  }
});
test('pricing reads endpoint types from locations rather than removed trip columns', async () => {
  const queries = [];
  const pricing = new BookingPricing();
  await pricing.trip({ query: async sql => { queries.push(sql); return [{ id: 1, from_type: 'airport', to_type: 'city' }]; } }, '1');
  assert(queries[0].includes('a.type AS from_type') && queries[0].includes('c.type AS to_type'));
  assert(!/t\.(from_type|to_type|city_id|direction)\b/.test(queries[0]));
});

test('bookings remain available inside the former cutoff but close at departure', async () => {
  const pricing = new BookingPricing();
  const tx = { query: async () => [{ reserved: 0 }] };
  const tripAt = timestamp => ({ id: 1, active: 1, trip_date: timestamp.split(' ')[0], departure_time: timestamp.split(' ')[1], status: 'open', passenger_capacity: 10, vehicle_available: 1 });
  await pricing.requireSeats(tx, tripAt(localNow(1)), 1);
  for (const departure of [localNow(), localNow(-1)]) {
    await assert.rejects(pricing.requireSeats(tx, tripAt(departure), 1), e => e.getStatus() === 409);
  }
  for (const override of [{ active: 0 }, { vehicle_available: 0 }, { status: 'departed' }, { status: 'cancelled' }, { status: 'full' }, { passenger_capacity: 0 }, { departure_time: null }]) {
    await assert.rejects(pricing.requireSeats(tx, { ...tripAt(localNow(1)), ...override }, 1), e => e.getStatus() === 409);
  }
  await assert.rejects(pricing.requireSeats({ query: async () => [{ reserved: 10 }] }, tripAt(localNow(1)), 1), e => e.getStatus() === 409);
});
test('trip requests reject the removed booking cutoff setting', async () => {
  const { service, writes } = tripFixture();
  await assert.rejects(service.save(CatalogResource.Trips, { ...tripInput, booking_cutoff_minutes: 60 }), e => e.getStatus() === 400);
  assert.equal(writes.length, 0);
});

test('phone OTP lookup retains international/local candidates and cross-account ambiguity', async () => {
  const queries = [];
  const db = { transaction: work => work(db), query: async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
    if (sql.includes('phone_lookup IN')) return [{ id: 1 }, { id: 2 }];
    return [];
  } };
  const service = new AuthService(db, config, {});
  await assert.rejects(() => service.requestOtp({ ip: '127.0.0.1', sessionID: 'test' },
    { channel: 'phone', identifier: '(604) 555-0123' }), error => error.getResponse().code === 'OTP_ACCOUNT_AMBIGUOUS');
  const lookup = queries.find(call => call.sql.includes('phone_lookup IN'));
  assert.deepEqual(lookup.args, ['16045550123', '6045550123', '16045550123', '6045550123']);
  assert.match(lookup.sql, /FROM shuttle_users WHERE phone_lookup IN/);
  assert.match(lookup.sql, /UNION ALL SELECT .* FROM shuttle_drivers WHERE REGEXP_REPLACE/);
  assert.match(lookup.sql, /LIMIT 2$/);
  assert(!queries.some(call => call.sql.includes('INSERT INTO hyper_core_otp_challenges')));
});

test('driver OTP looks up provisioned drivers only and never exchanges a customer challenge for a session', async () => {
  const driver = { ...account, role: 'driver', phone: '+12505550123', phone_verified: 1 };
  const { req, calls } = request();
  req.sessionID = 'driver-browser';
  let current = driver;
  let challenge;
  let code;
  const db = { transaction: work => work(db), async query(sql, args) {
    if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
    if (sql.includes('FROM shuttle_drivers WHERE REGEXP_REPLACE')) {
      assert.doesNotMatch(sql, /shuttle_users/);
      assert.deepEqual(args, ['12505550123', '2505550123']);
      return [current];
    }
    if (sql.includes('SELECT account_kind')) return [{ account_kind: current.role === 'driver' ? 'driver' : 'user' }];
    if (sql.includes('SELECT user_id FROM hyper_core_otp_challenges')) return [{ user_id: current.id }];
    if (sql.includes('HEX(a.revision)')) return [current];
    if (sql.includes('INSERT INTO hyper_core_otp_challenges')) {
      challenge = { channel: args[1], proof: args[3], contact_hash: args[4], session_hash: args[5], remaining: args[7] };
    }
    if (sql.includes('SELECT channel, proof')) return [challenge];
    return [];
  } };
  const auth = new AuthService(db, config, { async send(channel, recipient, deliveredCode) {
    assert.equal(channel, 'phone');
    assert.equal(recipient, driver.phone);
    code = deliveredCode;
    return true;
  } });
  const input = { channel: 'phone', identifier: '(250) 555-0123' };
  current = { ...driver, phone_verified: 0 };
  await assert.rejects(() => auth.requestOtp(req, input, true), error => error.getResponse().code === 'OTP_NOT_ALLOWED');
  current = driver;
  const { challengeId } = await auth.requestOtp(req, input, true);
  current = { ...driver, role: 'customer' };
  await assert.rejects(() => auth.verifyOtp(req, { challengeId, code }, true), { status: 401 });
  assert.equal(calls.regenerated, 0);
  current = driver;
  const session = await auth.verifyOtp(req, { challengeId, code }, true);
  assert.equal(session.profile.role, 'driver');
  assert.equal(req.session.cookie.originalMaxAge, 15 * 24 * 60 * 60 * 1000);
  assert.equal(req.session.driverExpiresAt, req.session.cookie.expires.getTime());
  assert.equal(calls.regenerated, 1);
});

test('driver trip reads use the session driver and return 404 after reassignment', async () => {
  const req = { principal: { id: '9', role: 'driver' } };
  const calls = [];
  let assigned = true;
  let bookings = [];
  const db = { transaction: (_isolation, work) => work(db), async query(sql, args) {
    calls.push({ sql, args });
    if (sql.includes('COUNT(*)')) return [{ total: '1' }];
    if (sql.includes('WHERE trip_id=?')) return bookings;
    if (assigned) return [{ id: '21', confirmedPassengers: String(bookings.length), vehicleCapacity: null }];
    return [];
  } };
  db.manager = db;
  const controller = new DriverTripsController(db, config);
  const list = await controller.list(req, { page: 1, pageSize: 20 });
  assert.deepEqual(list.items, [{ id: '21', confirmedPassengers: 0, vehicleCapacity: null }]);
  assert.equal(list.total, 1);
  assert.deepEqual(calls[0].args, ['9', driverServiceDate()]);
  assert.match(calls[0].sql, /t\.status<>'draft'.*t\.trip_date=\?/);
  assert.match(calls[1].sql, /ORDER BY t\.trip_date,t\.departure_time,t\.id/);
  const historyDate = addDriverServiceDays(driverServiceDate(), -30);
  await controller.list(req, { date: historyDate, page: 2, pageSize: 10 });
  assert.deepEqual(calls.at(-1).args, ['9', historyDate, 10, 10]);
  assert.throws(() => controller.list(req, { date: '2000-01-01', page: 1, pageSize: 20 }), { status: 400 });

  assert.deepEqual((await controller.manifest(req, '21')).bookings, []);
  bookings = [{ bookingNumber: 'HL-123', passengerTotal: 1 }];
  const manifest = await controller.manifest(req, '21');
  assert.deepEqual(manifest.bookings, bookings);
  assert.equal(manifest.trip.confirmedPassengers, 1);
  assert.match(calls.at(-1).sql, /trip_id=\? AND status='confirmed'/);
  assigned = false;
  await assert.rejects(() => controller.detail(req, '21'), { status: 404 });
  const before = calls.length;
  await assert.rejects(() => controller.manifest(req, '21'), { status: 404 });
  assert.equal(calls.length, before + 1, 'unassigned trip must never query booking rows');
  assert(calls.filter(({ sql }) => sql.includes('shuttle_trips')).every(({ sql, args }) => sql.includes('t.driver_id=?') && args[0] === '9'));
  assert.deepEqual(calls.at(-1).args, ['9', '21', historyDate]);
});

test('driver trip routes are read-only and catalog updates require an admin role', () => {
  const { RequestMethod } = require('@nestjs/common');
  const { METHOD_METADATA } = require('@nestjs/common/constants');
  const prototype = DriverTripsController.prototype;
  const methods = Object.getOwnPropertyNames(prototype)
    .map(name => Reflect.getMetadata(METHOD_METADATA, prototype[name]))
    .filter(method => method !== undefined);
  assert(methods.length > 0);
  assert(methods.every(method => method === RequestMethod.GET));
  assert(!Reflect.getMetadata('roles', AdminCatalogController).includes('driver'));
});

test('driver date filters accept calendar days and use Pacific midnight across offset changes', async () => {
  const validate = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const metadata = { type: 'query', metatype: DriverScheduleQuery };
  assert.equal((await validate.transform({ date: '2024-02-29' }, metadata)).date, '2024-02-29');
  for (const date of ['2025-02-29', '2025-03-09T00:00:00Z', '2025-3-9']) {
    await assert.rejects(() => validate.transform({ date }, metadata), { status: 400 });
  }
  const examples = {
    '2025-03-09T07:59:59Z': '2025-03-08',
    '2025-03-09T08:00:00Z': '2025-03-09',
    '2025-03-10T06:59:59Z': '2025-03-09',
    '2025-03-10T07:00:00Z': '2025-03-10',
    '2025-11-03T07:59:59Z': '2025-11-02',
    '2025-11-03T08:00:00Z': '2025-11-03',
  };
  for (const [instant, date] of Object.entries(examples)) assert.equal(driverServiceDate(new Date(instant)), date);
  assert.equal(addDriverServiceDays('2025-03-09', 1), '2025-03-10');
  assert.equal(addDriverServiceDays('2025-11-02', -1), '2025-11-01');
});

test('Google admin login only authenticates existing active admins and rotates the browser session', async () => {
  for (const candidate of [account, { ...account, role: 'customer' }, { ...account, role: 'driver' }, { ...account, is_active: 0 }, null]) {
    const queries = [];
    const db = { transaction: work => work(db), query: async (sql, args) => {
      queries.push({ sql, args });
      if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
      if (sql.includes('FROM shuttle_admins')) return candidate ? [candidate] : [];
      return [];
    } };
    const service = new AuthService(db, config, {});
    const { req, calls } = request();
    if (candidate === account) {
      const result = await service.loginGoogleAdmin(req, ' ADMIN@EXAMPLE.COM ');
      assert.equal(result.profile.role, 'super_admin');
      assert.equal(calls.regenerated, 1);
      assert.equal(calls.saved, 1);
      assert.equal(req.session.userId, String(account.id));
      assert.equal(req.session.cookie.originalMaxAge, 15 * 24 * 60 * 60 * 1000);
      assert.equal(req.session.adminExpiresAt, req.session.cookie.expires.getTime());
      assert(result.csrfToken);
    } else {
      await assert.rejects(service.loginGoogleAdmin(req, 'admin@example.com'), error => error.getStatus() === 401);
      assert.equal(calls.regenerated, 0);
    }
    assert.deepEqual(queries.find(call => call.sql.includes('FROM shuttle_admins')).args, ['admin@example.com']);
    assert(!queries.some(call => /INSERT INTO shuttle_(users|admins|account_identities)/.test(call.sql)));
  }
});

test('Google authorization binds a saved five-minute state and PKCE verifier to the browser', async () => {
  const service = new AdminGoogleAuth({ get: () => ({ clientId: 'client.apps.googleusercontent.com', clientSecret: 'secret', redirectUri: 'http://localhost:4201/auth/callback' }) }, { limitAdminGoogle: async () => {} });
  const { req, calls } = request();
  const { url } = await service.start(req);
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://accounts.google.com');
  assert.equal(parsed.searchParams.get('redirect_uri'), 'http://localhost:4201/auth/callback');
  assert.equal(parsed.searchParams.get('state'), req.session.adminGoogle.state);
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsed.searchParams.get('code_challenge'), require('node:crypto').createHash('sha256').update(req.session.adminGoogle.verifier).digest('base64url'));
  assert(!url.includes('secret'));
  assert.equal(calls.saved, 1);
});

test('Google callback rejects missing, mismatched and expired browser state before contacting Google', async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async () => { throw new Error('Must not contact Google'); };
  const service = new AdminGoogleAuth({ get: () => ({ clientId: 'client', clientSecret: 'secret' }) }, { limitAdminGoogle: async () => {} });
  for (const pending of [undefined, { state: 'expected', verifier: 'verifier', expires: Date.now() - 1 }, { state: 'other', verifier: 'verifier', expires: Date.now() + 60000 }]) {
    const { req } = request(); req.session.adminGoogle = pending;
    await assert.rejects(service.finish(req, { code: 'code', state: 'expected' }), /Google sign-in expired/);
    assert.equal(req.session.adminGoogle, undefined);
  }
});

test('Google callback exchanges the bound code on the server, verifies Google identity and consumes state', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  const requests = [], authenticated = [];
  const settings = { clientId: 'client', clientSecret: 'secret', redirectUri: 'http://localhost:4201/auth/callback' };
  let identity = { sub: 'google-subject', email: 'admin@gmail.com', email_verified: true };
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    return { ok: true, json: async () => url.endsWith('/token') ? { access_token: 'server-only-token', token_type: 'Bearer' } : identity };
  };
  const service = new AdminGoogleAuth({ get: () => settings }, { limitAdminGoogle: async () => {}, loginGoogleAdmin: async (req, email) => { authenticated.push(email); return { profile: { role: 'super_admin' }, csrfToken: 'fresh' }; } });
  const make = () => { const { req } = request(); req.session.adminGoogle = { state: 'state', verifier: 'pkce', expires: Date.now() + 60000 }; return req; };
  const req = make();
  const result = await service.finish(req, { code: 'authorization-code', state: 'state' });
  assert.equal(result.csrfToken, 'fresh');
  assert.deepEqual(authenticated, ['admin@gmail.com']);
  assert.equal(requests[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(requests[0].options.body.get('client_secret'), 'secret');
  assert.equal(requests[0].options.body.get('code_verifier'), 'pkce');
  assert.equal(requests[1].url, 'https://openidconnect.googleapis.com/v1/userinfo');
  assert.equal(requests[1].options.headers.Authorization, 'Bearer server-only-token');
  assert(!JSON.stringify(result).includes('server-only-token'));
  await assert.rejects(service.finish(req, { code: 'authorization-code', state: 'state' }), /expired/);
  for (const bad of [null, {}, { ...identity, email_verified: false }, { ...identity, email: 'admin@thirdparty.invalid' }, { ...identity, sub: undefined }]) {
    identity = bad;
    await assert.rejects(service.finish(make(), { code: 'code', state: 'state' }), error => error.getStatus() === 401);
  }
  assert.equal(authenticated.length, 1);
  identity = { sub: 'workspace-subject', email: 'admin@hyperlane.ca', email_verified: true, hd: 'hyperlane.ca' };
  await service.finish(make(), { code: 'code', state: 'state' });
  assert.equal(authenticated[1], 'admin@hyperlane.ca');
  global.fetch = async () => ({ ok: false });
  await assert.rejects(service.finish(make(), { code: 'rejected-code', state: 'state' }), /could not be verified/);
});

test('Google endpoints disable cleanly without credentials and callback DTO rejects missing fields', async () => {
  const service = new AdminGoogleAuth({ get: () => null }, {});
  assert.equal(service.enabled(), false);
  await assert.rejects(service.start(request().req), error => error.getStatus() === 503);
  await assert.rejects(validation.transform({ code: '', state: 'state' }, { type: 'body', metatype: GoogleCallbackInput }));
  await assert.rejects(validation.transform({ code: 'code', state: 'state', access_token: 'forged' }, { type: 'body', metatype: GoogleCallbackInput }));
});

test('hosted Google admin login accepts only hyperlane.ca and the exact Gmail exception', async () => {
  for (const environment of ['staging', 'production']) {
    for (const email of ['admin@hyperlane.ca', 'SEBINALB@gmail.com', 'ADMIN@HYPERLANE.CA']) {
      const { req, calls } = request();
      await authFixture({ ...account, email: email.toLowerCase() }, 1, environment).service.loginGoogleAdmin(req, email);
      assert.equal(calls.regenerated, 1);
    }
    for (const email of ['admin@gmail.com', 'sebinalb+admin@gmail.com', 'sebinalb@googlemail.com', 'admin@sub.hyperlane.ca', 'admin@hyperlane.ca.evil.com', 'admin@evilhyperlane.ca', 'admin@other.ca']) {
      const { req, calls } = request();
      const { service, queries } = authFixture({ ...account, email }, 1, environment);
      await assert.rejects(service.loginGoogleAdmin(req, email), e => e.getResponse().code === 'GOOGLE_ADMIN_EMAIL_NOT_ALLOWED');
      assert.equal(calls.regenerated, 0);
      assert.equal(queries.length, 0);
    }
    for (const user of [null, { ...account, is_active: 0 }]) {
      await assert.rejects(authFixture(user, 1, environment).service.loginGoogleAdmin(request().req, 'sebinalb@gmail.com'), e => e.getStatus() === 401);
    }
  }
  await authFixture().service.loginGoogleAdmin(request().req, 'admin@gmail.com');
});

test('hosted OAuth callback requires the hyperlane.ca Workspace claim before authenticating', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  let identity, authenticated = 0;
  global.fetch = async url => ({ ok: true, json: async () => url.endsWith('/token') ? { access_token: 'token', token_type: 'Bearer' } : identity });
  for (const environment of ['staging', 'production']) {
    const service = new AdminGoogleAuth({ get: key => key === 'appEnv' ? environment : { clientId: 'client', clientSecret: 'secret', redirectUri: 'https://admin-staging.hyperlane.ca/auth/callback' } },
      { limitAdminGoogle: async () => {}, loginGoogleAdmin: async () => { authenticated++; } });
    for (const hd of [undefined, 'other.ca', 'hyperlane.ca']) {
      identity = { sub: 'subject', email: 'admin@hyperlane.ca', email_verified: true, hd };
      const { req } = request(); req.session.adminGoogle = { state: 'state', verifier: 'pkce', expires: Date.now() + 60000 };
      if (hd === 'hyperlane.ca') await service.finish(req, { code: 'code', state: 'state' });
      else await assert.rejects(service.finish(req, { code: 'code', state: 'state' }), e => e.getStatus() === 401);
    }
  }
  assert.equal(authenticated, 2);
});

test('Google admin login distinguishes unprovisioned and inactive accounts without creating one', async () => {
  for (const [candidate, code] of [[null, 'GOOGLE_ADMIN_NOT_FOUND'], [{ ...account, is_active: 0 }, 'GOOGLE_ADMIN_INACTIVE']]) {
    const db = { transaction: work => work(db), query: async sql => {
      if (sql.includes('SELECT attempts')) return [{ attempts: 1 }];
      if (sql.includes('FROM shuttle_admins')) return candidate ? [candidate] : [];
      return [];
    } };
    await assert.rejects(new AuthService(db, config, {}).loginGoogleAdmin(request().req, 'admin@gmail.com'), error => error.getResponse().code === code);
  }
});

test('pickup point writes use stop names and reject the removed address field', async () => {
  const { service, writes } = tripFixture();
  const point = { point_type: 'city', owner_id: '9', name: 'Kitimat Hotel', is_default: false, active: true, map: { placeId: 'test-place' } };
  await service.save(CatalogResource.Stops, point);
  assert.equal(writes[0].values.name, 'Kitimat Hotel');
  assert.equal(writes[0].values.location_id, '9');
  assert.equal('address' in writes[0].values, false);
  await assert.rejects(service.save(CatalogResource.Stops, { ...point, address: 'Removed street address' }), error => error.getStatus() === 400);
  assert.equal(writes.length, 1);
});

test('stop catalog derives type through its parent and never references removed stop columns', async () => {
  const queries=[];
  const tx={query:async(sql,args)=>{queries.push({sql,args});return sql.includes('COUNT(*)')?[{total:0}]:[];}};
  const repository=new CatalogRepository({transaction:async(_,work)=>work(tx)});
  await repository.list(CatalogResource.Stops,new CatalogQuery(),true);
  await repository.find(tx,CatalogResource.Stops,'42',true);
  for(const {sql} of queries){
    assert(sql.includes('stop_location.id=p.location_id'));
    assert(!/user_address_id|city_id|p\.point_type/.test(sql));
  }
  assert(queries.some(({sql})=>sql.includes('stop_location.type AS point_type')));
  assert(queries.at(-1).sql.endsWith('FOR UPDATE'));
  const {service,writes}=tripFixture();
  await service.save(CatalogResource.Stops,{point_type:'city',owner_id:'9',name:'Hotel',is_default:false,active:true,map:{placeId:'test-place'}});
  for(const key of ['point_type','city_id','user_address_id']) assert.equal(key in writes[0].values,false);
});

test('trip lifecycle defaults to draft, rejects retired fields and enforces forward transitions', async () => {
  const { service, writes } = tripFixture();
  const { status, ...withoutStatus } = tripInput;
  await service.save(CatalogResource.Trips, withoutStatus);
  assert.equal(writes[0].values.status, 'draft');
  assert.equal(writes[0].values.active, undefined);
  for (const changes of [{ active: true }, { status: 'scheduled' }, { status: 'full' }, { status: 'delayed' }, { status: 'completed' }, { status: 'departed' }]) {
    await assert.rejects(service.save(CatalogResource.Trips, { ...tripInput, ...changes }), e => e.getStatus() === 400);
  }
  for (const [from, to] of [['draft','open'], ['open','departed'], ['departed','completed'], ['open','cancelled']]) {
    const fixture = tripFixture({ id: 7, ...tripInput, status: from }, true);
    await fixture.service.save(CatalogResource.Trips, { ...tripInput, status: to }, '7');
    assert.equal(fixture.writes[0].values.status, to);
  }
  for (const [from,to] of [['open','completed'], ['completed','open'], ['cancelled','open'], ['departed','draft']]) {
    const fixture = tripFixture({ id: 7, ...tripInput, status: from });
    await assert.rejects(fixture.service.save(CatalogResource.Trips, { ...tripInput, status: to }, '7'), e => e.getStatus() === 409);
  }
  const booked = tripFixture({ id: 7, ...tripInput }, true);
  await assert.rejects(booked.service.save(CatalogResource.Trips, { ...tripInput, status: 'draft' }, '7'), e => e.getStatus() === 409);
});

test('delay estimates are local valid datetimes later than departure and can be cleared', async () => {
  const { service, writes } = tripFixture();
  await service.save(CatalogResource.Trips, { ...tripInput, estimated_departure_at: '2030-11-15T09:00' });
  assert.equal(writes[0].values.estimated_departure_at, '2030-11-15 09:00:00');
  await service.save(CatalogResource.Trips, { ...tripInput, estimated_departure_at: null });
  assert.equal(writes[1].values.estimated_departure_at, null);
  for (const estimate of ['2030-11-15T08:30', '2030-11-15T08:29', '2030-02-30T09:00', '2030-11-15T09:00Z', 'invalid']) {
    await assert.rejects(service.save(CatalogResource.Trips, { ...tripInput, estimated_departure_at: estimate }), e => e.getStatus() === 400);
  }
});

test('delays extend booking availability and full trips reopen when reservations release seats', async () => {
  const pricing = new BookingPricing();
  const trip = { id: 1, active: 1, trip_date: localNow(-1).split(' ')[0], departure_time: localNow(-1).split(' ')[1], estimated_departure_at: localNow(10), status: 'open', passenger_capacity: 10, vehicle_available: 1 };
  await pricing.requireSeats({ query: async () => [{ reserved: 9 }] }, trip, 1);
  await assert.rejects(pricing.requireSeats({ query: async () => [{ reserved: 10 }] }, trip, 1), e => e.getStatus() === 409);
  await pricing.requireSeats({ query: async () => [{ reserved: 9 }] }, trip, 1);
  for (const status of ['draft','departed','completed','cancelled']) {
    await assert.rejects(pricing.requireSeats({ query: async () => [{ reserved: 0 }] }, { ...trip, status }, 1), e => e.getStatus() === 409);
  }
});

test('schedule uses lifecycle filtering and reports numeric calculated seat availability', async () => {
  const queries = [];
  const tx = { query: async sql => { queries.push(sql); return sql.includes('COUNT(*)') ? [{total:1}] : [{id:7,status:'open',fare:'50.00',remaining_seats:'0'}]; } };
  const repository = new CatalogRepository({ transaction: (_, work) => work(tx) });
  const result = await repository.list(CatalogResource.Trips, Object.assign(new CatalogQuery(), {page:1,pageSize:10}), true);
  assert.equal(result.items[0].remaining_seats, 0);
  assert(queries.every(sql => sql.includes("t.status='open'") && !sql.includes('t.active')));
  assert(queries[1].includes('SUM(b.passenger_total)') && queries[1].includes('AS remaining_seats'));
});

test('booking quotes validate a single passenger count and price every seat consistently', async () => {
  const { QuoteInput } = load('modules/bookings/booking.dto');
  const validation = new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true});
  const base = { serviceMode:'shuttle', tripId:'7', pickup:{pointId:'2'}, dropoff:{pointId:'3'}, passengerCount:3 };
  await validation.transform(base,{type:'body',metatype:QuoteInput});
  for(const count of [0,-1,101,1.5,'2',null]) {
    await assert.rejects(validation.transform({...base,passengerCount:count},{type:'body',metatype:QuoteInput}),e=>e.getStatus()===400);
  }
  await assert.rejects(validation.transform({...base,adults:3},{type:'body',metatype:QuoteInput}),e=>e.getStatus()===400);
  const pricing=new BookingPricing();let checked;
  pricing.trip=async()=>({fare:'50.00'});pricing.requireSeats=async(_,trip,count)=>{checked=count;};pricing.stop=async()=>0;
  const result=await pricing.quote({},base,'individual');
  assert.equal(checked,3);assert.equal(result.passengerTotal,3);assert.equal(result.subtotalCents,15000);assert.equal(result.totalCents,15750);
});

test('booking creation normalizes passenger phones, allows omitted phones and rejects invalid phones', async () => {
  const writes=[];
  const tx={query:async(sql,args)=>{
    if(sql.includes('SELECT account_type,is_active'))return [{account_type:'individual',is_active:1}];
    writes.push({sql,args});return {insertId:42};
  }};
  const quote={passengerTotal:2,totalCents:10500,subtotalCents:10000,discountCents:0,customFeeCents:0,promoCode:null};
  const pricing={lockTrips:async()=>{},quote:async()=>quote,snapshot:async()=>null};
  const service=new BookingsService({}, {get:()=>false},pricing);
  const base={serviceMode:'shuttle',tripId:'7',passengerCount:2,travellers:[{fullName:'Lead'},{fullName:'Companion'}],booker:{name:'Lead',email:'lead@example.invalid',phone:'+16045550123'},childSafetyAgreed:false,paymentMethod:'manual'};
  await assert.rejects(service.reserve(tx,'1','1',{...base,travellers:[{fullName:'Lead'}]},'public'),e=>e.getStatus()===400);
  await assert.rejects(service.reserve(tx,'1','1',{...base,travellers:[{fullName:'Lead'},{fullName:'Companion',phone:'not-a-number'}]},'public'),e=>e.getStatus()===400);
  await assert.rejects(service.reserve(tx,'1','1',base,'public'),e=>e.getStatus()===400);
  assert.equal(writes.length,0);
  base.travellers[1].phone='(604) 555-0123';
  base.travellers[1].email='COMPANION@EXAMPLE.INVALID';
  await service.reserve(tx,'1','1',base,'public');
  const passengers=writes.filter(row=>row.sql.includes('INSERT INTO shuttle_booking_passengers'));
  assert.deepEqual(passengers.map(row=>row.args),[['42','Lead',null,null],['42','Companion','+16045550123','companion@example.invalid']]);
  assert(passengers.every(row=>!row.sql.includes('age')));
  const booking=writes.find(row=>row.sql.includes('INSERT INTO shuttle_bookings'));
  assert(!/passenger_(adult|child|infant)/.test(booking.sql));
  assert.equal(booking.args.length,(booking.sql.match(/\?/g)||[]).length);
});

test('passenger edits preserve omitted phone numbers and normalize or clear explicit updates', async () => {
  const writes=[];
  const tx={query:async(sql,args)=>{if(sql.includes('ORDER BY id LIMIT 1'))return [{id:7}];writes.push({sql,args});}};
  const service=new BookingsService({}, {}, {});
  service.passengerMutation=async(actor,id,revision,driverAllowed,work)=>work(tx,{id:42});
  service.requireEditable=async()=>{};service.audit=async()=>{};
  await service.editTraveller({id:'1'},'7',{revision:1,fullName:'Updated name'});
  assert(!writes[0].sql.includes('phone='));assert.deepEqual(writes[0].args,['Updated name','7',42]);
  await service.editTraveller({id:'1'},'7',{revision:2,fullName:'Updated name',phone:'(604) 555-0123'});
  assert.deepEqual(writes[1].args,['Updated name','+16045550123','7',42]);
  await service.editTraveller({id:'1'},'7',{revision:3,fullName:'Updated name',phone:''});
  assert.equal(writes[2].args[1],null);
  await assert.rejects(service.editTraveller({id:'1'},'8',{revision:4,fullName:'Companion',phone:''}),e=>e.getStatus()===400);
  await assert.rejects(service.editTraveller({id:'1'},'7',{revision:4,fullName:'Updated name',phone:'bad-number'}),e=>e.getStatus()===400);
  assert.equal(writes.length,3);
});

test('customer and kiosk requests cannot select manual or invoice payment', async () => {
  const service=new BookingsService({transaction(){assert.fail('Offline payment must be rejected before a database transaction');}}, {get:()=>true}, {});
  for(const role of ['customer','hotel','corporate']) {
    for(const paymentMethod of ['manual','invoice']) {
      assert.throws(()=>service.create({id:'1',role},'test-key',{paymentMethod}),e=>e.getStatus()===403);
    }
  }
  for(const paymentMethod of ['manual','invoice']) {
    assert.throws(()=>service.createKiosk(Buffer.from('test'),'test-key',{serviceMode:'shuttle',paymentMethod,quotedTotalCents:1000,pickup:{pointId:'1'}}),e=>[400,403].includes(e.getStatus()));
  }
});

test('free payment requires a server-verified zero total and records no card charge', async () => {
  const queries=[];
  const tx={query:async(sql,args)=>{
    if(sql.includes('SELECT account_type,is_active'))return [{account_type:'individual',is_active:1}];
    queries.push({sql,args});return {insertId:42};
  }};
  const quote={passengerTotal:1,totalCents:1050,subtotalCents:1000,customFeeCents:0,discountCents:0,promoCode:null};
  const service=new BookingsService({}, {get:()=>false}, {lockTrips:async()=>{},quote:async()=>quote,snapshot:async()=>null});
  const input={serviceMode:'shuttle',tripId:'1',passengerCount:1,travellers:[{fullName:'Lead'}],booker:{name:'Lead',email:'test@example.invalid',phone:'+16045550123'},childSafetyAgreed:false,paymentMethod:'free'};
  await assert.rejects(service.reserve(tx,'1','1',input,'public'),e=>e.getStatus()===400);
  assert.equal(queries.length,0);
  quote.totalCents=0;quote.discountCents=1000;
  const result=await service.reserve(tx,'1','1',input,'public');
  assert.equal(result.paymentMethod,'free');assert.equal(result.status,'pending_confirmation');
  const payment=queries.find(q=>q.sql.includes('INSERT INTO shuttle_payments'));
  assert.equal(payment.args[1],'free');assert.equal(payment.args[2],'0.00');assert.equal(payment.args[3],'paid');
  assert(!queries.some(q=>q.sql.includes('hyper_core_card_attempts')));
});

test('guest checkout grants one-booking session access without authenticating an account', async () => {
  const calls=[];const db={transaction:async work=>work({query:async sql=>sql.includes('SELECT attempts')?[{attempts:1}]:[]})};
  const commands={createGuest:async(scope,key,input)=>{calls.push({scope,key,input});return {id:'42',bookingNumber:'GUEST-42',paymentMethod:'card'};},quoteGuest:async()=>({totalCents:1000})};
  const payments={checkout:async(...args)=>{calls.push(args);return {id:'42',paymentStatus:'paid'};}};
  const controller=new GuestBookingsController(db,commands,payments);
  const req={ip:'127.0.0.1',sessionID:'browser-one',session:{csrfToken:'csrf',save:done=>done()}};
  await controller.create(req,'guest-key-00000001',{});await controller.create(req,'guest-key-00000001',{});
  assert.deepEqual(req.session.guestBookingIds,['42']);assert.equal(req.session.userId,undefined);assert.equal(calls[0].scope,calls[1].scope);assert.notEqual(calls[0].scope,req.sessionID);
  await controller.checkout(req,'42');await controller.reconcile(req,'42');
  assert.deepEqual(calls.slice(2),[['42','public',true],['42','public',false]]);
  for(const id of ['43','bad'])await assert.rejects(controller.checkout(req,id),e=>e.getStatus()===404);
  await assert.rejects(controller.checkout({session:{guestBookingIds:[]}},'42'),e=>e.getStatus()===404);
});
test('guest quote and creation reject excessive requests before booking work', async () => {
  const db={transaction:async work=>work({query:async sql=>sql.includes('SELECT attempts')?[{attempts:999}]:[]})};
  const controller=new GuestBookingsController(db,{quoteGuest(){assert.fail('Rate-limited request reached pricing');},createGuest(){assert.fail('Rate-limited request created a booking');}},{});
  await assert.rejects(controller.quote({ip:'test'},{}),e=>e.getStatus()===429);
  await assert.rejects(controller.create({ip:'test'},'guest-key-00000001',{}),e=>e.getStatus()===429);
});
test('guest customer creation reuses matching customers, rejects collisions and never updates identities', async () => {
  const booker={name:'Guest',email:'guest@example.invalid',phone:'+16045550123'};
  for(const kind of ['new','existing','inactive','business','staff','phone-collision','driver']){
    const queries=[];
    const tx={query:async(sql,args)=>{
      queries.push({sql,args});
      if(sql.includes('SELECT id,account_kind'))return [{id:42,account_kind:kind==='staff'?'admin':'user'}];
      if(sql.includes('SELECT id FROM shuttle_users'))return kind==='phone-collision'?[{id:99}]:kind==='existing'?[{id:42}]:[];
      if(sql.includes('SELECT id FROM shuttle_drivers'))return kind==='driver'?[{id:99}]:[];
      if(sql.includes('SELECT id,role,is_active,phone_lookup'))return ['existing','inactive','business'].includes(kind)?[{id:42,role:kind==='business'?'hotel':'customer',is_active:kind==='inactive'?0:1,phone_lookup:'16045550123'}]:[];
      return {insertId:42};
    }};
    const service=new BookingsService({}, {getOrThrow:()=>({secret:'test-secret'})},{});
    if(['new','existing'].includes(kind)){
      assert.equal(await service.guestCustomer(tx,booker),'42');
      assert.equal(queries.filter(q=>q.sql.startsWith('INSERT INTO shuttle_users')).length,kind==='new'?1:0);
    }else await assert.rejects(service.guestCustomer(tx,booker),e=>e.getStatus()===409);
    assert(!queries.some(q=>/^UPDATE shuttle_(users|admins|drivers)/.test(q.sql)));
  }
});
test('development accepts Mailinator guest bookings and keeps retries idempotent', async () => {
  let command,reservations=0;
  const tx={query:async(sql,args)=>{
    if(sql.startsWith('INSERT INTO hyper_core_commands')){command??={request_hash:args[2],response:null};return {};}
    if(sql.startsWith('SELECT request_hash'))return [command];
    if(sql.startsWith('UPDATE hyper_core_commands')){command.response=args[0];return {};}
    assert.fail('Unexpected query '+sql);
  }};
  const service=new BookingsService({transaction:async(_,work)=>work(tx)},{get:key=>key==='appEnv'?'development':undefined},{});
  service.guestCustomer=async()=> '42';service.reserve=async(_,owner,actor,input,channel)=>{reservations++;assert.equal(owner,'42');assert.equal(actor,null);assert.equal(channel,'public');assert.equal(input.booker.email,'guest@mailinator.com');return {id:'7',bookingNumber:'GUEST-7',paymentMethod:'card'};};
  const input={booker:{name:' Guest ',email:'GUEST@MAILINATOR.COM',phone:'+16045550123'},paymentMethod:'card'};
  const first=await service.createGuest('session-hash','guest-key-00000001',input);
  const retry=await service.createGuest('session-hash','guest-key-00000001',input);
  assert.equal(first.id,retry.id);assert.equal(reservations,1);
  await assert.rejects(service.createGuest('session-hash','guest-key-00000001',{...input,passengerCount:3}),e=>e.getStatus()===409);
});

test('unassigned open trips stay bookable and assigned vehicle capacity is enforced', async () => {
  const pricing=new BookingPricing(),seen=[];
  const departure=localNow(60);
  const tx={query:async sql=>{
    seen.push(sql);
    if(sql.includes('SELECT t.id,t.trip_date'))return [{id:32,active:1,trip_date:departure.split(' ')[0],departure_time:departure.split(' ')[1],status:'open',passenger_capacity:null,vehicle_available:1}];
    return [{reserved:14}];
  }};
  const trip=await pricing.trip(tx,'32');await pricing.requireSeats(tx,trip,1);
  await pricing.requireSeats(tx,trip,2);
  await assert.rejects(pricing.requireSeats(tx,{...trip,passenger_capacity:15},2),e=>e.getStatus()===409);
  assert(seen[0].includes('v.passenger_capacity') && !seen[0].includes('seat_capacity'));
  assert(seen[0].includes('IF(t.vehicle_id IS NULL,1,COALESCE(v.active,0))'));
  for(const status of ['draft','departed','completed','cancelled'])await assert.rejects(pricing.requireSeats(tx,{...trip,status},1),e=>e.getStatus()===409);
  await assert.rejects(pricing.requireSeats(tx,{...trip,vehicle_available:0},1),e=>e.getStatus()===409);
});

test('kiosk availability derives capacity from an optional assigned vehicle', async () => {
  const sql=[];const controller=new KioskController({query:async statement=>{sql.push(statement);return [];}},config,{}, {}, {});
  controller.requireActive=()=>{};
  await controller.schedule({},'2030-01-01');
  assert(sql[0].includes('LEFT JOIN shuttle_vehicles'));
  assert(sql[0].includes('v.passenger_capacity') && !sql[0].includes('seat_capacity'));
  assert(sql[0].includes('(t.vehicle_id IS NULL OR v.active=1)'));
});

test('unassigned vehicle availability stays unknown instead of turning into zero seats',async()=>{
  const repository=new CatalogRepository({});
  assert.equal(repository.present({id:7,remaining_seats:null}).remaining_seats,null);
  assert.equal(repository.present({id:7,remaining_seats:'0'}).remaining_seats,0);
  const controller=new KioskController({query:async()=>[{id:7,fromLocationId:1,toLocationId:2,remaining:null,fare:'50.00'}]},config,{}, {}, {});
  controller.requireActive=()=>{};
  const result=await controller.schedule({},'2030-01-01');
  assert.equal(result.items[0].remaining,null);
});

test('hosted email rules block registration and all booking entry points before identity or booking writes',async()=>{
 const input={serviceMode:'shuttle',tripId:'1',passengerCount:1,travellers:[{fullName:'Passenger'}],
  pickup:{pointId:'1'},dropoff:{pointId:'2'},booker:{name:'Passenger',email:'alice@mailinator.com',phone:'+16045550123'},
  paymentMethod:'card',quotedTotalCents:10500,childSafetyAgreed:false};
 for(const environment of ['staging','production']){
  const config={get:key=>key==='appEnv'?environment:false,getOrThrow:key=>key==='session'?{secret:'test-secret'}:{}};
  const db={transaction:async()=>assert.fail('Invalid email reached a write transaction')};
  const bookings=new BookingsService(db,config,{});
  for(const action of [()=>bookings.create({id:'1',role:'customer'},'key',input),()=>bookings.createGuest('scope','key',input),
   ()=>bookings.createKiosk(Buffer.from('device'),'key',input),()=>bookings.edit({id:'1'},'1',{booker:input.booker,revision:1})]){
   await assert.rejects(action(),error=>error.getStatus()===400&&error.getResponse().code==='EMAIL_DISPOSABLE_NOT_ALLOWED');
  }
  const auth=new AuthService(db,config,{});auth.limit=async()=>{};
  await assert.rejects(auth.register({fullName:'Passenger',email:input.booker.email,phone:input.booker.phone,password:'TestPass123!'},'test-ip'),
   error=>error.getResponse().code==='EMAIL_DISPOSABLE_NOT_ALLOWED');
 }
});

test('hosted checkout blocks old junk booking contacts while payment reconciliation stays available',async()=>{
 const config={get:key=>key==='appEnv'?'production':false};let reads=0;
 const booking={booking_number:'OLD-1',booker_email:'alice@example.invalid',status:'pending_payment',payment_method:'card',payment_status:'pending',total_amount:'50.00'};
 const db={query:async()=>{reads++;return [booking];}};
 const payments=new PaymentsService(db,{}, {},{},config);
 await assert.rejects(payments.checkout('1','public',true),error=>error.getResponse().code==='EMAIL_PLACEHOLDER_NOT_ALLOWED');
 assert.equal(reads,1);
 booking.payment_method='free';booking.status='pending_confirmation';booking.payment_status='paid';
 const result=await payments.checkout('1','public',false);assert.equal(result.paymentStatus,'paid');
});

test('optional passenger emails are validated by the hosted policy before any booking write',async()=>{
 const service=new BookingsService({transaction(){assert.fail('Rejected passenger email reached persistence');}}, {get:key=>key==='appEnv'?'production':false}, {});
 service.emailPolicy.lookup=async()=>[{exchange:'mx.valid-mail.ca',priority:10}];
 const input={serviceMode:'shuttle',tripId:'1',passengerCount:2,paymentMethod:'card',booker:{name:'Alice',email:'alice@gmail.com',phone:'+16045550123'},
  travellers:[{fullName:'Alice'},{fullName:'Companion',phone:'+16045550124',email:'companion@mailinator.com'}]};
 await assert.rejects(service.createGuest('scope','guest-key-00000001',input),error=>error.getResponse().code==='EMAIL_DISPOSABLE_NOT_ALLOWED');
 const {TravellerInput}=load('modules/bookings/booking.dto');
 const validation=new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true});
 const passenger=await validation.transform({fullName:'Companion',phone:'+16045550124',email:'companion@gmail.com'},{type:'body',metatype:TravellerInput});
 assert.equal(passenger.email,'companion@gmail.com');
 await assert.rejects(validation.transform({fullName:'Companion',phone:'+16045550124',email:'not-an-email'},{type:'body',metatype:TravellerInput}),error=>error.getStatus()===400);
});

test('vehicle capacity cannot shrink below reservations on an assigned trip',async()=>{
 let written=false;
 const tx={query:async()=>[{id:7}]};
 const repository={find:async()=>({id:'2',passenger_capacity:15}),write:async()=>{written=true;}};
 const service=new CatalogService({transaction:async work=>work(tx)},repository);
 await assert.rejects(service.save(CatalogResource.Vehicles,{unit_number:'VAN-1',passenger_capacity:5,active:true},'2'),error=>error.getStatus()===409);
 assert.equal(written,false);
});

test('assigning a vehicle below the number of reserved seats is rejected',async()=>{
 let written=false;
 const tx={query:async()=>[{reserved:12}]};
 const repository={find:async(_,resource,id)=>resource==='trips'?{...tripInput,id:'7'}:resource==='locations'?{id,type:id==='1'?'airport':'city'}:{id,passenger_capacity:10},
  write:async()=>{written=true;}};
 const service=new CatalogService({transaction:async work=>work(tx)},repository);
 await assert.rejects(service.save(CatalogResource.Trips,{...tripInput,vehicle_id:'2'},'7'),error=>error.getStatus()===409);
 assert.equal(written,false);
});


function driverCreationFixture({ duplicatePhone = false, duplicateDriver = false, duplicateEmail = false, activeAdmin = true } = {}) {
  const writes = [];
  const tx = { query: async (sql, params) => {
    if (sql.startsWith('SELECT id,role,is_active')) return [{ id: 1, role: 'super_admin', is_active: Number(activeAdmin) }];
    if (sql.startsWith('SELECT id FROM shuttle_users')) return duplicateDriver || (duplicatePhone && params[2] !== params[3]) ? [{ id: 7 }] : [];
    if (sql.startsWith('INSERT INTO shuttle_account_identities')) {
      if (duplicateEmail) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      writes.push({ sql, params }); return { insertId: 42 };
    }
    writes.push({ sql, params }); return {};
  } };
  return { controller: new AdminDriversController({ transaction: async fn => fn(tx) }), writes };
}
const driverActor = { principal: { id: '1', role: 'super_admin' } };
const newDriver = { fullName: 'Jane Driver', email: 'jane@example.com', phone: '(250) 555-0123' };

test('driver creation validates input and normalizes the phone for OTP access', async () => {
  const input = await validate({ ...newDriver, fullName: ' Jane Driver ', email: 'JANE@example.com' }, CreateDriverInput);
  const { controller, writes } = driverCreationFixture();
  assert.deepEqual(await controller.create(driverActor, input), { id: '42', fullName: 'Jane Driver', phone: '+12505550123', active: true });
  assert.deepEqual(writes[0].params, ['jane@example.com']);
  assert.deepEqual(writes[1].params, [42, 'Jane Driver', 'jane@example.com', '+12505550123']);
  assert(writes[1].sql.includes("'!phone-otp-only',1,1"));
  for (const invalid of [{ ...newDriver, fullName: ' ' }, { ...newDriver, email: 'invalid' }, { ...newDriver, role: 'super_admin' }]) {
    await assert.rejects(validate(invalid, CreateDriverInput));
  }
});

test('driver creation requires an active superadmin and rejects unusable or duplicate contacts', async () => {
  assert.deepEqual(Reflect.getMetadata('roles', AdminDriversController.prototype.create), ['super_admin']);
  for (const [options, input, status] of [
    [{ activeAdmin: false }, newDriver, 403],
    [{ duplicatePhone: true }, newDriver, 409],
    [{ duplicateEmail: true }, newDriver, 409],
    [{}, { ...newDriver, phone: '+1' }, 400],
  ]) {
    const { controller, writes } = driverCreationFixture(options);
    await assert.rejects(controller.create(driverActor, input), error => error.getStatus() === status);
    assert.equal(writes.length, 0);
  }
});


test('shared phone exception permits a customer contact but still rejects an existing driver', async () => {
  const input = { ...newDriver, phone: '+91 95626 61412' };
  const fixture = driverCreationFixture({ duplicatePhone: true });
  const result = await fixture.controller.create(driverActor, input);
  assert.equal(result.phone, '+919562661412');
  const existingDriver = driverCreationFixture({ duplicateDriver: true });
  await assert.rejects(existingDriver.controller.create(driverActor, input), error => error.getStatus() === 409);
  assert.equal(existingDriver.writes.length, 0);
});

test('shared phone sign-in keeps customer and driver lookups separate', async () => {
  const service = new AuthService({}, config, {});
  const queries = [];
  const tx = { query: async sql => {
    queries.push(sql);
    return sql.includes('FROM shuttle_users') ? [{ id: 10, role: 'customer' }] : [{ id: 20, role: 'driver' }];
  } };
  assert.equal((await service.findByContact(tx, 'phone', '+919562661412'))[0].role, 'customer');
  assert.equal((await service.findByContact(tx, 'phone', '+919562661412', true))[0].role, 'driver');
  assert.equal(queries.length, 2);
  assert(!queries.some(sql => sql.includes('UNION')));
});


test('trip sorting accepts only known columns and orders every page on the server', async () => {
  const expected = { route: 'trip_from.name', departure: 't.trip_date', driver: 'trip_driver.full_name', vehicle: 'trip_vehicle.unit_number', bookings: 'booking_count', status: 'CAST(t.status AS CHAR)' };
  for (const [sort, expression] of Object.entries(expected)) {
    for (const order of ['asc', 'desc']) {
      const query = await validate({ sort, order, page: '2' }, CatalogQuery);
      const seen = [];
      const repository = new CatalogRepository({ transaction: async (_, work) => work({ query: async sql => {
        seen.push(sql); return sql.startsWith('SELECT COUNT(*) AS total') ? [{ total: 31 }] : [];
      } }) });
      await repository.list(CatalogResource.Trips, query, false);
      assert(seen[1].includes(expression));
      assert(seen[1].includes(`t.id ${order.toUpperCase()} LIMIT ? OFFSET ?`));
      assert(seen[1].slice(seen[1].lastIndexOf('ORDER BY')).includes(`${order.toUpperCase()},`));
    }
  }
  for (const input of [{ sort: 't.id; DROP TABLE shuttle_trips' }, { order: 'DESC;--' }]) {
    await assert.rejects(validate(input, CatalogQuery));
  }
});


for (const [kind, role, expiryKey] of [['admin', 'super_admin', 'adminExpiresAt'], ['driver', 'driver', 'driverExpiresAt']]) {
test(`${kind} session lasts 15 days in the cookie and MySQL store, then expires on the server`, async () => {
  const ttl = 15 * 24 * 60 * 60 * 1000;
  const { req, calls } = request();
  const service = new AuthService({ manager: { query: async sql => sql.includes('SELECT account_kind') ? [{ account_kind: kind }] : [{ ...account, role }] } }, config, {});
  await service.startSession(req, { ...account, role });
  assert.equal(req.session.cookie.originalMaxAge, ttl);
  assert(req.session[expiryKey] >= Date.now() + ttl - 1000);
  assert.equal((await service.principal(req)).role, role);

  // Exercise the installed store without a database: cookie expiry overrides its 8-hour fallback.
  const Store = require('express-mysql-session')(require('express-session'));
  const store = Object.create(Store.prototype);
  store.options = { expiration: 28800000, schema: { tableName: 'hyper_core_sessions', columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' } } };
  const writes = [];
  store.query = async (sql, params) => { writes.push(params); return []; };
  await store.set('admin-session', req.session);
  await store.touch('admin-session', req.session);
  assert.equal(writes[0][5], Math.round(req.session[expiryKey] / 1000));
  assert.equal(writes[1][2], Math.round(req.session[expiryKey] / 1000));

  req.session[expiryKey] = Date.now();
  assert.equal(await service.principal(req), null);
  assert.equal(calls.destroyed, 1);
});

}

test('customer sessions retain their configured cookie lifetime', async () => {
  for (const role of ['customer']) {
    const { req } = request();
    const service = new AuthService({}, config, {});
    await service.startSession(req, { ...account, role });
    assert.equal(req.session.cookie.originalMaxAge, 28800000);
    assert.equal(req.session.adminExpiresAt, undefined);
  }
});

test('booking status reason is optional, trims provided text, and rejects invalid or oversized reasons', async () => {
  for (const reason of [undefined, '', '   ']) {
    const input = await validate({ revision: 2, status: 'completed', ...(reason !== undefined ? { reason } : {}) }, StatusInput);
    assert.equal(input.reason, undefined);
  }
  assert.equal((await validate({ revision: 2, status: 'completed', reason: ' Reviewed ' }, StatusInput)).reason, 'Reviewed');
  for (const reason of [42, 'x'.repeat(501)]) await assert.rejects(validate({ revision: 2, status: 'completed', reason }, StatusInput));
});

test('booking status updates without a reason write SQL NULL and retain the audit trail', async () => {
  const writes = [];
  const tx = { query: async (sql, args) => { writes.push({ sql, args }); return []; } };
  const service = new BookingsService({}, config, { lockTrips: async () => {} });
  service.mutate = async (_, id, revision, work) => {
    await work(tx, { id, status: 'confirmed', trip_id: 1, payment_method: 'card', payment_status: 'paid', promo_code: null });
    return { id, revision: revision + 1 };
  };
  await service.status({ id: '1', role: 'dispatcher' }, '2', { revision: 2, status: 'cancelled' });
  assert.deepEqual(writes.find(row => row.sql.startsWith('UPDATE shuttle_bookings SET status=')).args, ['cancelled', null, '2']);
  const audit = writes.find(row => row.sql.includes('hyper_core_booking_audit'));
  assert(audit);
  assert(audit.args.some(arg => typeof arg === 'string' && arg.includes('"reason":null')));
});


test('location and pickup writes require map data, retain existing references and replace obsolete pins', async () => {
  for (const resource of [CatalogResource.Locations, CatalogResource.Airports, CatalogResource.Cities, CatalogResource.Stops]) {
    const saved = new Map(); const writes = [];
    const repository = {
      find: async (_, kind, id) => saved.get(kind + ':' + id) || ([CatalogResource.Locations, CatalogResource.Cities].includes(kind) && id === '9' ? { id: '9', type: 'city' } : undefined),
      write: async (_, kind, values, id = '42') => { saved.set(kind + ':' + id, { id, ...values }); writes.push(values); return id; },
      present: row => row,
    };
    const service = new CatalogService({ transaction: work => work({}) }, repository);
    const input = resource === CatalogResource.Stops ? { name: 'Entrance', active: true, owner_id: '9', point_type: 'city', is_default: false }
      : { name: 'Place', active: true, ...(resource === CatalogResource.Locations ? { type: 'city' } : {}) };
    await assert.rejects(service.save(resource, input), error => error.getStatus() === 400);
    for (const map of [{}, { latitude: 50 }, { latitude: 91, longitude: 1 }, { latitude: 1, longitude: -181 }, { placeId: 'pin', latitude: 50 }, { placeId: 12 }]) {
      await assert.rejects(service.save(resource, { ...input, map }), error => error.getStatus() === 400);
    }
    await service.save(resource, { ...input, map: { placeId: 'precise-place' } });
    assert.equal(writes[0].google_place_id, 'precise-place');
    assert.equal(writes[0].latitude, null);
    await service.save(resource, input, '42'); // An unchanged saved reference survives a metadata-only update.
    assert.equal(writes.at(-1).google_place_id, 'precise-place');
    const googleMap = { placeId: 'precise-place', latitude: 54.05, longitude: -128.65 };
    if (resource === CatalogResource.Stops) {
      await assert.rejects(service.save(resource, { ...input, map: googleMap }, '42'), { status: 400 });
    } else {
      await service.save(resource, { ...input, map: googleMap }, '42');
      const expiry = writes.at(-1).google_coordinates_expires_at;
      assert(expiry);
      assert.equal(writes.at(-1).latitude, 54.05);
      assert.equal(writes.at(-1).longitude, -128.65);
      await service.save(resource, { ...input, map: { placeId: 'precise-place' } }, '42');
      assert.equal(writes.at(-1).google_coordinates_expires_at, expiry);
      assert.equal(writes.at(-1).latitude, 54.05);
    }
    await service.save(resource, { ...input, map: { latitude: 1e-8, longitude: -128.6535612345678 } }, '42');
    assert.equal(writes.at(-1).google_place_id, null);
    assert.equal(writes.at(-1).latitude, 1e-8); assert.equal(writes.at(-1).longitude, -128.65356123);
    await service.save(resource, { ...input, map: { placeId: 'new-place' } }, '42');
    assert.equal(writes.at(-1).latitude, null); assert.equal(writes.at(-1).longitude, null);
  }
});

test('driver navigation resolves confirmed booking stops and custom snapshots after assignment validation', async () => {
  let assigned = true; const seen = [];
  let status = 'pending';
  const tx = { query: async (sql, params) => {
    seen.push({ sql, params });
    if (sql.startsWith('SELECT CAST(b.id AS CHAR)')) return [{ bookingId: '8', bookingNumber: 'HC8', passengerTotal: 1, revision: 3,
      pickup_name: 'Northwest Terrace Regional Airport (YXT)', pickup_point_id: 7, pickup_location_type: 'airport',
      pickup_address: '100 Main Street', pickup_instructions: 'Meet in the lobby',
      pickup_google_place_id: 'airport-place', pickup_latitude: null, pickup_longitude: null,
      dropoff_name: 'Custom address', dropoff_address: '25 Oak St, Kitimat, BC', dropoff_google_place_id: null,
      dropoff_latitude: '54.05000000', dropoff_longitude: '-128.65000000' }];
    if (sql.includes('FROM shuttle_booking_passengers p')) return [{
      id: '23', bookingId: '8', name: 'Test Passenger', phone: '+12505550123', callAttempted: 1, status,
    }];
    return assigned ? [{ id: '42', confirmedPassengers: '1' }] : [];
  } };
  const controller = new DriverTripsController({ transaction: (_, work) => work(tx) }, { get: () => ({}) });
  const req = { principal: { id: '9', role: 'driver', phoneVerified: true } };
  const result = await controller.navigation(req, '42');
  assert.deepEqual(result.bookings, [{ bookingId: '8', bookingNumber: 'HC8', passengerTotal: 1, revision: 3,
    passengers: [{ id: '23', name: 'Test Passenger', phone: '+12505550123', canCall: true, callAttempted: true, status: 'pending', droppedOff: false }],
    pickup: { key: 'point:7', name: 'Northwest Terrace Regional Airport (YXT)', isAirport: true,
      address: '100 Main Street', meetingInstructions: 'Meet in the lobby', placeId: 'airport-place', latitude: null, longitude: null },
    dropoff: { key: JSON.stringify(['address', '25 oak st, kitimat, bc', null, 54.05, -128.65]), name: 'Custom address',
      isAirport: false, address: '25 Oak St, Kitimat, BC', meetingInstructions: null, placeId: null, latitude: 54.05, longitude: -128.65 } }]);
  assert(seen[0].sql.includes('t.driver_id=?')); assert.equal(seen[0].params[0], '9');
  assert(seen[1].sql.includes("b.status='confirmed'"));
  assert(seen[1].sql.includes('CASE WHEN b.pickup_address_id IS NOT NULL'));
  assert.match(seen[1].sql, /LEFT JOIN shuttle_locations pickup_location ON pickup_location.id=pickup_point.location_id/);
  assert.match(seen[1].sql, /LEFT JOIN shuttle_locations dropoff_location ON dropoff_location.id=dropoff_point.location_id/);
  status = 'dropped_off';
  const completed = await controller.navigation(req, '42');
  assert.deepEqual(completed.bookings[0].passengers, [{
    id: '23', name: 'Test Passenger', phone: '+12505550123', canCall: false, callAttempted: true, status: 'checked_in', droppedOff: true,
  }]);
  assigned = false; const before = seen.length;
  await assert.rejects(controller.navigation(req, '42'), error => error.getStatus() === 404);
  assert.equal(seen.length, before + 1);
});

test('driver progress requires current assignment, matching revision and pickup before drop-off', async () => {
  const actor = { id: '9', role: 'driver' };
  const booking = { id: 8, trip_id: 42, status: 'confirmed', hyper_core_revision: 3 };
  const passenger = { checkin_status: 'pending', dropped_off_at: null };
  const audit = [];
  let assigned = '9';
  let tripStatus = 'open';
  let callAttempted = false;
  const tx = { query: async (sql, args) => {
    if (sql.includes('FROM shuttle_bookings')) return [booking];
    if (sql.startsWith('SELECT driver_id')) return [{ driver_id: assigned }];
    if (sql.startsWith('SELECT status')) return [{ status: tripStatus }];
    if (sql.startsWith('SELECT checkin_status')) return [passenger];
    if (sql.includes('FROM hyper_core_booking_audit')) return callAttempted ? [{ attempted: 1 }] : [];
    if (sql.includes('SET checkin_status=')) passenger.checkin_status = args[0];
    if (sql.includes('dropped_off_at=UTC_TIMESTAMP()')) passenger.dropped_off_at = '2030-11-15 08:15:00';
    if (sql.includes('SET hyper_core_revision=')) booking.hyper_core_revision++;
    if (sql.includes('INSERT INTO hyper_core_booking_audit')) audit.push(JSON.parse(args[3]));
    return [];
  } };
  const db = { query: async () => [{ booking_id: 8 }], transaction: (_, work) => work(tx) };
  const service = new BookingsService(db, config, {});
  const input = { tripId: '42', revision: 3 };
  await assert.rejects(service.transport(actor, '23', { ...input, action: 'dropoff' }), { status: 409 });
  await assert.rejects(service.transport(actor, '23', { ...input, action: 'no_show' }), { status: 409 });
  await service.transport(actor, '23', { ...input, action: 'pickup' });
  assert.equal(passenger.checkin_status, 'boarded');
  await assert.rejects(service.transport(actor, '23', { ...input, action: 'pickup' }), { status: 409 });
  assigned = '10';
  await assert.rejects(service.transport(actor, '23', { ...input, revision: 4, action: 'dropoff' }), { status: 404 });
  assigned = '9';
  tripStatus = 'cancelled';
  await assert.rejects(service.transport(actor, '23', { ...input, revision: 4, action: 'dropoff' }), { status: 409 });
  tripStatus = 'departed';
  await service.transport(actor, '23', { ...input, revision: 4, action: 'dropoff' });
  assert.equal(passenger.checkin_status, 'dropped_off');
  assert.ok(passenger.dropped_off_at);
  await assert.rejects(service.transport(actor, '23', { ...input, revision: 5, action: 'dropoff' }), { status: 409 });
  assert.deepEqual(audit.map(item => item.action), ['pickup', 'dropoff']);
  passenger.checkin_status = 'pending';
  callAttempted = true;
  await service.transport(actor, '23', { ...input, revision: 5, action: 'no_show' });
  assert.equal(passenger.checkin_status, 'no_show');
});

test('masked calling checks assignment and calls the driver first without returning a passenger number', async t => {
  const driverPhone = '+16045550123', passengerPhone = '+12505550123', sender = '+17785550123';
  const actor = { id: '9', role: 'driver', phoneVerified: true, phone: driverPhone };
  let assigned = false, attempts = 1;
  const audit = [];
  const tx = { query: async sql => sql.startsWith('SELECT attempts') ? [{ attempts }] : [] };
  const db = {
    query: async (sql, params) => {
      assert.match(sql, /t\.id=\? AND t\.driver_id=\?/);
      assert.deepEqual(params, ['23', '42', '9']);
      return assigned ? [{ booking_id: 8, phone: passengerPhone }] : [];
    },
    transaction: work => work(tx),
    manager: { query: async (sql, params) => audit.push(params) },
  };
  const config = { get: key => key === 'driverVoice' ? { sender, sid: 'AC' + 'a'.repeat(32), token: 'test' } : undefined };
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/api\.twilio\.com\/.*\/Calls\.json$/);
    assert.equal(options.body.get('To'), driverPhone);
    assert.equal(options.body.get('From'), sender);
    assert.ok(options.body.get('Twiml').includes('callerId="' + sender + '"'));
    assert.ok(options.body.get('Twiml').includes('<Number>' + passengerPhone + '</Number>'));
    return new Response(null, { status: 201 });
  });
  const service = new BookingsService(db, config, {});
  await assert.rejects(service.callPassenger(actor, '23', '42'), { status: 404 });
  assigned = true;
  assert.equal(await service.callPassenger(actor, '23', '42'), undefined);
  attempts = 2;
  await assert.rejects(service.callPassenger(actor, '23', '42'), { status: 429 });
  assert.equal(calls.mock.callCount(), 1);
  assert.deepEqual(audit, [['8', '9', 'driver_call_requested', '{"passengerId":"23","tripId":"42"}']]);
});
