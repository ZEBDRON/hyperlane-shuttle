const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { of, firstValueFrom } = require('rxjs');

function signal(value) {
  const read = () => value;
  read.asReadonly = () => read;
  read.set = next => value = next;
  return read;
}
const input = value => signal(value);
input.required = () => signal(undefined);
const decorator = () => target => target;
class HttpClient {}
class HttpErrorResponse extends Error {}
class AuthClient {}
class Api {}
class Params {
  constructor(values = {}) { this.values = values; }
  set(key, value) { return new Params({ ...this.values, [key]: value }); }
}
const baseToken = Symbol('apiBase');

// Exercise the actual application methods with isolated Angular/HTTP adapters.
// HTTP/database integration is covered separately in a configured environment.
function load(filename, api, auth, http, browser = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/app', filename), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
  }).outputText;
  vm.runInNewContext(code, {
    exports, console, Intl, Date, setTimeout, clearTimeout, URL, URLSearchParams, Blob, window: browser, document: browser.document,
    require: name => {
      if (name === '@angular/core') return {
        Component: decorator, Injectable: decorator, ViewChild: decorator, HostListener: decorator,
        forwardRef: fn => fn, signal, input, output: () => ({ emit() { return undefined; } }),
        inject: token => token === HttpClient ? http : token === AuthClient ? auth : token === baseToken ? 'http://localhost:3000/api/v1' : api,
      };
      if (name === '@angular/common/http') return { HttpClient, HttpErrorResponse, HttpParams: Params };
      if (name === '@angular/common') return { DatePipe: class {} };
      if (name === '@angular/forms') return { FormsModule: class {}, NG_VALUE_ACCESSOR: Symbol('valueAccessor') };
      if (name === './location-name-input') return { LocationNameInput: class {} };
      if (name === './google-places') return load('google-places.ts', api, auth, http, browser);
      if (name === '../environments/environment') return { environment: { googleMapsApiKey: 'test-browser-key' } };
      if (name === '@hyperlane-shuttle/shuttle-auth') return { HYPER_CORE_API_BASE: baseToken };
      if (name === '@hyperlane-shuttle/shuttle-auth/phone-input') return { ShuttlePhoneInput: class {} };
      if (name === './success-notice') return load('success-notice.ts', api, auth, http, browser);
      if (name === './admin-auth') return { AdminAuthClient: AuthClient };
      if (name === './admin-api') return { AdminApi: Api };
      if (name === './driver-editor') return { DriverEditor: class {} };
      if (name === './admin-accounts') return { AdminAccounts: class {} };
      if (name === './catalog-editor') return { CatalogEditor: class {} };
      if (name === './trip-import') return { TripImport: class {} };
      if (name === './trip-import-excel') return browser.excel;
      if (name === 'rxjs') return { firstValueFrom };
      throw new Error(name);
    },
  });
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('each success notice gets a fresh three seconds and can be dismissed immediately', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createSuccessNotice } = load('success-notice.ts');
  const notice = createSuccessNotice();
  notice.show('Booking updated');
  t.mock.timers.tick(2000);
  notice.show('Trip updated');
  t.mock.timers.tick(2999);
  assert.equal(notice.message(), 'Trip updated');
  t.mock.timers.tick(1);
  assert.equal(notice.message(), '');
  notice.show('Driver updated');
  notice.clear();
  assert.equal(notice.message(), '');
});

test('administrator directory creates normalized email accounts and saves roles/access using internal IDs', async () => {
  const writes = [], reads = [];
  const { AdminAccounts } = load('admin-accounts.ts', {
    administrators: async query => { reads.push(query); return { items: [], total: 0 }; },
    createAdministrator: async input => writes.push(['create', input]),
    updateAdministrator: async (...args) => writes.push(['update', ...args]),
  });
  const directory = new AdminAccounts(); directory.allowed.set(true); directory.currentAdminId.set('1');
  directory.open(); assert.equal(directory.selectedRole, 'read_only');
  directory.fullName = ' Naveen Mathew '; directory.email = ' NAVEEN@HYPERLANE.CA '; directory.selectedRole = 'super_admin';
  await directory.save();
  assert.deepEqual(plain(writes[0]), ['create', { fullName: 'Naveen Mathew', email: 'naveen@hyperlane.ca', role: 'super_admin' }]);
  assert.equal(reads[0].pageSize, 15);
  directory.open({ id: '2', fullName: 'Naveen', email: 'naveen@hyperlane.ca', role: 'super_admin', active: true });
  directory.selectedRole = 'dispatcher'; directory.active = false; await directory.save();
  assert.deepEqual(plain(writes[1]), ['update', '2', { role: 'dispatcher', active: false }]);
  assert.match(directory.notice.message(), /naveen@hyperlane.ca/);
});

test('administrator directory blocks self changes and readonly writes and retains failed form values', async () => {
  let writes = 0;
  const error = new HttpErrorResponse(); error.status = 409; error.error = { message: 'At least one active superadmin must remain' };
  const { AdminAccounts } = load('admin-accounts.ts', { updateAdministrator: async () => { writes++; throw error; } });
  const directory = new AdminAccounts(); directory.allowed.set(true); directory.currentAdminId.set('1');
  const admin = { id: '2', fullName: 'Other', email: 'other@hyperlane.ca', role: 'super_admin', active: true };
  directory.open({ ...admin, id: '1' }); assert.equal(directory.editing(), null);
  directory.open(admin); directory.active = false; await directory.save();
  assert.match(directory.formError(), /At least one active superadmin/); assert.equal(directory.active, false);
  assert.equal(directory.saving(), false);
  directory.allowed.set(false); await directory.save(); assert.equal(writes, 1);
});

test('administrator searches are paginated and stale results cannot replace new searches or a destroyed directory', async () => {
  const pending = [];
  const { AdminAccounts } = load('admin-accounts.ts', { administrators: query => new Promise(resolve => pending.push({ query, resolve })) });
  const directory = new AdminAccounts(); directory.allowed.set(true); directory.page = 2; directory.search = ' Naveen ';
  const first = directory.load();
  assert.equal(pending[0].query.q, 'Naveen'); assert.equal(pending[0].query.page, 2);
  directory.search = 'Sebin'; const second = directory.load();
  pending[1].resolve({ items: [{ id: 'new' }], total: 20 }); await second;
  pending[0].resolve({ items: [{ id: 'old' }], total: 20 }); await first;
  assert.equal(directory.administrators()[0].id, 'new');
  const last = directory.load(); directory.ngOnDestroy();
  pending[2].resolve({ items: [{ id: 'late' }], total: 1 }); await last;
  assert.equal(directory.administrators()[0].id, 'new');
});

test('administrator API sends credentialed reads and CSRF-protected access writes', async () => {
  const writes = [], reads = [];
  const { AdminApi } = load('admin-api.ts', {}, { write: async (...args) => writes.push(args) }, { get: (url, options) => { reads.push({ url, options }); return of({ items: [], total: 0 }); } });
  const api = new AdminApi();
  await api.administrators({ q: 'Naveen', page: 2, pageSize: 15 });
  assert(reads[0].options.withCredentials); assert.match(reads[0].url, /admin\/accounts$/);
  await api.createAdministrator({ fullName: 'Naveen', email: 'naveen@hyperlane.ca', role: 'super_admin' });
  await api.updateAdministrator('2', { role: 'read_only', active: true });
  assert.deepEqual(plain(writes[0]), ['/admin/accounts', { fullName: 'Naveen', email: 'naveen@hyperlane.ca', role: 'super_admin' }, 'POST']);
  assert.deepEqual(plain(writes[1]), ['/admin/accounts/2', { role: 'read_only', active: true }, 'PUT']);
});

test('Excel import validates and previews before writing, prevents repeat submission and preserves failed previews', async () => {
  const rows = [{ from_location_id: '2', to_location_id: '1', trip_date: '2030-01-15', departure_time: '07:30', fare_cents: 6500, status: 'draft' }];
  let writes = 0;
  const error = new HttpErrorResponse(); error.status = 400; error.error = { message: 'Trip 1: A trip already exists. No trips were imported.' };
  const { TripImport } = load('trip-import.ts', { importTrips: async () => { writes++; throw error; } }, {}, {}, { excel: { readTripWorkbook: async () => ({ trips: rows, errors: [] }) } });
  const importer = new TripImport(); importer.allowed.set(true);
  await importer.selectFile({ target: { value: 'file', files: [{ name: 'Trips.xlsx', size: 100, arrayBuffer: async () => new ArrayBuffer(0) }] } });
  assert.equal(writes, 0); assert.equal(importer.rows().length, 1);
  await importer.importTrips();
  assert.equal(writes, 1); assert.match(importer.message(), /already exists/); assert.equal(importer.rows().length, 1);
  importer.errors.set(['Invalid row']); await importer.importTrips(); assert.equal(writes, 1);
  importer.errors.set([]); importer.allowed.set(false); await importer.importTrips(); assert.equal(writes, 1);
  importer.allowed.set(true);
  await importer.selectFile({ target: { value: '', files: [{ name: 'bad.xls', size: 10 }] } });
  assert.match(importer.message(), /Choose an .xlsx/); assert.equal(importer.rows().length, 0);
});

test('Excel import is available to writers only and refreshes page one after success', async () => {
  const { app, calls } = appFixture();
  app.profile.set({ ...profile, role: 'read_only' }); app.openTripImport(); assert.equal(app.tripImportOpen(), false);
  app.profile.set(profile); app.openTripImport(); assert.equal(app.tripImportOpen(), true);
  app.view = 'Trips'; app.page = 3; await app.tripsImported(2);
  assert.equal(app.tripImportOpen(), false); assert.equal(calls[0][1].page, 1); assert.match(app.notice.message(), /2 trips imported/);
});

test('trip table requests one server page of 15 with every active filter', async () => {
  const { app, calls } = appFixture({ trips: async query => { calls.push(['trips', query]); return { items: [{ id: '31' }], total: 46 }; } });
  app.view = 'Trips'; app.page = 3; app.date = '2026-11-15'; app.cityFilter = '2'; app.status = 'open'; app.assignmentFilter = 'driver'; app.search = ' Kitimat ';
  await app.loadView();
  assert.deepEqual(plain(calls[0]), ['trips', { trip_date: '2026-11-15', city_id: '2', sort: 'departure', order: 'asc', status: 'open', assignment: 'driver', q: 'Kitimat', page: 3, pageSize: 15 }]);
  assert.equal(app.visibleTrips.length, 1); assert.equal(app.tripsTotal, 46); assert.equal(app.pageCount, 4); assert.equal(app.rangeEnd, 45);
  app.filtersChanged(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1][1].page, 1); assert.equal(app.page, 1);
});

test('trip pagination clamps an emptied last page and handles zero matching trips', async () => {
  const pages = [];
  const { app, api } = appFixture({ trips: async query => { pages.push(query.page); return { items: query.page === 2 ? [{ id: '16' }] : [], total: 16 }; } });
  app.view = 'Trips'; app.page = 3;
  await app.loadView();
  assert.deepEqual(pages, [3, 2]); assert.equal(app.page, 2); assert.equal(app.rangeEnd, 16);
  api.trips = async () => ({ items: [], total: 0 });
  await app.loadView();
  assert.equal(app.page, 1); assert.equal(app.pageCount, 1); assert.equal(app.rangeEnd, 0);
});

test('trip API loads one requested page without fetching the entire catalog', async () => {
  const calls = [];
  const { AdminApi } = load('admin-api.ts', {}, {}, { get: (url, options) => { calls.push({ url, params: options.params.values }); return of({ items: [{ id: '16', driver_id: '0', vehicle_id: '0' }], total: 40, page: 2, pageSize: 15 }); } });
  const result = await new AdminApi().trips({ page: 2, pageSize: 15, status: 'open' });
  assert.equal(calls.length, 1); assert.match(calls[0].url, /catalog\/trips$/);
  assert.deepEqual(plain(calls[0].params), { page: '2', pageSize: '15', status: 'open' });
  assert.equal(result.total, 40); assert.equal(result.items[0].driver_id, null);
});

test('inline status changes save only the status, retain the saved selection and reload trips', async () => {
  const changes = []; let finish;
  const { app, calls } = appFixture({ updateTripStatus: (...args) => { changes.push(args); return new Promise(resolve => finish = resolve); } });
  app.view = 'Trips';
  const trip = { id: '42', status: 'open', booking_count: 1 };
  const select = { value: 'departed' };
  const saving = app.changeTripStatus(trip, { target: select });
  assert.equal(select.value, 'open'); assert.equal(trip.status, 'open');
  assert.equal(app.tripStatusSaving(), '42');
  await app.changeTripStatus(trip, { target: { value: 'cancelled' } });
  assert.deepEqual(changes, [['42', 'departed']]);
  finish({ id: '42', status: 'departed' }); await saving;
  assert.equal(app.tripStatusSaving(), null);
  assert.equal(calls[0][0], 'trips');
  assert.match(app.notice.message(), /Status updated/);
});

test('inline status failures retain the prior status and enforce transitions and roles', async () => {
  const changes = [];
  const { app } = appFixture({ updateTripStatus: async (...args) => { changes.push(args); const error = new HttpErrorResponse(); error.status = 409; error.error = { message: 'Invalid trip transition' }; throw error; } });
  const trip = { id: '42', status: 'open', booking_count: 1 };
  const select = { value: 'departed' };
  await app.changeTripStatus(trip, { target: select });
  assert.equal(select.value, 'open'); assert.equal(trip.status, 'open');
  assert.match(app.error(), /Invalid trip transition/); assert.equal(app.tripStatusSaving(), null);
  await app.changeTripStatus(trip, { target: { value: 'draft' } });
  await app.changeTripStatus(trip, { target: { value: 'completed' } });
  app.profile.set({ ...profile, role: 'read_only' });
  await app.changeTripStatus(trip, { target: { value: 'departed' } });
  app.profile.set(profile); app.demo.set(true);
  await app.changeTripStatus(trip, { target: { value: 'departed' } });
  assert.deepEqual(changes, [['42', 'departed']]);
  assert.deepEqual(plain(app.tripStatusChoices({ ...trip, status: 'completed' })), ['completed']);
});

test('trip booking count opens the exact trip and clears incompatible search/status filters', async () => {
  const { app, calls } = appFixture();
  app.view = 'Trips'; app.search = 'vehicle'; app.status = 'open'; app.assignmentFilter = 'driver'; app.page = 4;
  app.cities.set([{ id: '2', type: 'city', name: 'Kitimat' }]);
  const trip = { id: '42', from_location_id: '2', to_location_id: '1', trip_date: '2026-11-15', booking_count: 31 };
  assert.equal(app.tripBookingCount(trip), 31);
  app.openTripBookings(trip);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.view, 'Bookings');
  assert.equal(app.assignmentFilter, '');
  assert.deepEqual(plain(calls[0]), ['bookings', { q: '', date: '2026-11-15', status: '', cityId: '2', tripId: '42', page: 1, pageSize: 15 }]);
  app.changePage(2);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1][1].tripId, '42');
  app.resetFilters();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.tripFilter, ''); assert.equal(app.date, ''); assert.equal(app.cityFilter, '');
  app.tripFilter = '42'; app.navigate('Trips', '', false);
  assert.equal(app.tripFilter, '');
});

test('preview trip counts count bookings rather than passengers and filter departures independently', () => {
  const { app } = appFixture(); app.demo.set(true);
  const trip = { id: '42', trip_date: '2026-11-15' };
  app.bookings.set([{ tripId: '42', tripDate: trip.trip_date, status: 'confirmed', passengerTotal: 4 }, { tripId: '42', tripDate: trip.trip_date, status: 'cancelled', passengerTotal: 2 }, { tripId: '43', tripDate: trip.trip_date, status: 'confirmed', passengerTotal: 1 }]);
  assert.equal(app.tripBookingCount(trip), 2);
  assert.equal(app.tripBookingCount({ id: '44' }), 0);
  app.openTripBookings(trip);
  assert.equal(app.filteredBookings.length, 2);
  assert(app.filteredBookings.every(booking => booking.tripId === '42'));
});
const profile = { id: '1', role: 'super_admin', fullName: 'Admin' };
const booking = { id: '2', bookingNumber: 'HL-2', status: 'confirmed', passengerTotal: 2, revision: 7, cityId: '1' };
function appFixture(overrides = {}) {
  const calls = [];
  const api = {
    catalog: async (resource, query) => { calls.push(['catalog', resource, query]); return []; },
    trips: async query => { calls.push(['trips', query]); return { items: [], total: 0, page: query.page }; },
    drivers: async () => [],
    dashboard: async scope => {
      calls.push(['dashboard', scope]);
      return {
        serviceDate: '2026-11-15', summary: { pendingConfirmation: 45, confirmed: 100, trips: 12, passengers: 83 },
        attention: { missingDrivers: 2, missingVehicles: 3 }, statuses: [{ status: 'confirmed', count: 100 }],
        todayTrips: [], upcomingBookings: [booking],
      };
    },
    bookings: async query => { calls.push(['bookings', query]); return { items: [booking], total: 80, page: query.page }; },
    booking: async id => { calls.push(['booking', id]); return booking; },
    updateBookingStatus: async (...args) => { calls.push(['status', ...args]); },
    setAccountActive: async (...args) => { calls.push(['account', ...args]); },
    ...overrides,
  };
  const auth = { logout: async () => undefined, me: async () => profile };
  const { App } = load('app.ts', api, auth);
  const app = new App();
  app.profile.set(profile);
  return { app, calls, api };
}

test('typed API reads all admin endpoints with credentials and encoded, defined query parameters', async () => {
  const calls = [];
  const http = { get: (url, options) => { calls.push({ url, options }); return of({ items: [], total: 0 }); } };
  const { AdminApi } = load('admin-api.ts', {}, {}, http);
  const api = new AdminApi();
  await api.dashboard({ date: '2026-11-15', unused: undefined });
  await api.bookings({ q: 'Olivia & Co', status: 'confirmed', cityId: '3', page: 2, pageSize: 6 });
  await api.booking('2');
  await api.drivers();
  for (const resource of ['airports', 'cities', 'stops', 'vehicles', 'trips']) await api.catalog(resource);
  assert(calls.every(call => call.options.withCredentials));
  assert.equal(calls[0].url, 'http://localhost:3000/api/v1/admin/dashboard');
  assert.deepEqual(plain(calls[0].options.params.values), { date: '2026-11-15' });
  assert.equal(calls[1].options.params.values.q, 'Olivia & Co');
  assert.equal(calls[1].options.params.values.page, '2');
  assert.equal(calls[2].url, 'http://localhost:3000/api/v1/admin/bookings/2');
  assert.equal(calls[3].url, 'http://localhost:3000/api/v1/admin/drivers');
  assert.deepEqual(calls.slice(4).map(call => call.url.split('/').pop()), ['airports', 'cities', 'stops', 'vehicles', 'trips']);
});

test('all writes use the CSRF-protected admin client and exact backend methods/payloads', async () => {
  const writes = [];
  const { AdminApi } = load('admin-api.ts', {}, { write: async (...args) => writes.push(args) }, {});
  const api = new AdminApi();
  await api.updateBookingStatus('2', 7, 'confirmed', 'Reviewed');
  assert.deepEqual(plain(writes[0]), ['/admin/bookings/2/status', { revision: 7, status: 'confirmed', reason: 'Reviewed' }, 'PATCH']);
  for (const resource of ['airports', 'cities', 'stops', 'vehicles', 'trips']) {
    await api.saveCatalog(resource, { active: true });
    await api.saveCatalog(resource, { active: false }, '4');
  }
  assert(writes.slice(1, 13).every((args, i) => args[2] === (i % 2 ? 'PUT' : 'POST')));
  await api.setAccountActive('9', false);
  assert.deepEqual(plain(writes.at(-1)), ['/admin/accounts/9/active', { active: false }, 'PUT']);
  await api.updateTripStatus('42', 'departed');
  assert.deepEqual(plain(writes.at(-1)), ['/admin/catalog/trips/42/status', { status: 'departed' }, 'PATCH']);
});

test('exports paginate with the active filters; incomplete results fail visibly', async () => {
  const calls = [];
  const http = { get: (_, options) => {
    calls.push(options.params.values);
    return of(Number(options.params.values.page) === 1 ? { items: Array(100).fill(booking), total: 101 } : { items: [booking], total: 101 });
  } };
  const { AdminApi } = load('admin-api.ts', {}, {}, http);
  assert.equal((await new AdminApi().allBookings({ q: 'Olivia', date: '2026-11-15' })).length, 101);
  assert.deepEqual(calls.map(call => call.page), ['1', '2']);
  assert(calls.every(call => call.q === 'Olivia' && call.date === '2026-11-15' && call.pageSize === '100'));
  const broken = load('admin-api.ts', {}, {}, { get: () => of({ items: [], total: 1 }) }).AdminApi;
  await assert.rejects(new broken().drivers(), /results changed/);
});

test('dashboard uses aggregate counts rather than the six upcoming booking rows', async () => {
  const { app, calls } = appFixture();
  app.date = '2026-11-15'; await app.loadView();
  assert.equal(app.pending, 45); assert.equal(app.confirmed, 100); assert.equal(app.tripCount, 12);
  assert.equal(app.passengerCount, 83); assert.equal(app.missingDrivers, 2); assert.equal(app.missingVehicles, 3);
  assert.equal(app.totalScopedBookings, 100); assert.equal(app.bookingPage.length, 1);
  assert.deepEqual(plain(calls[0]), ['dashboard', { date: '2026-11-15' }]);
});

test('bookings keep server pagination by default and sort all matching rows without sending sort parameters', async () => {
  const rows = Array.from({ length: 16 }, (_, index) => ({ ...booking, id: String(index + 1), passengerTotal: 16 - index }));
  const { app, calls } = appFixture({ allBookings: async query => {
    calls.push(['allBookings', query]);
    return [...rows];
  } });
  app.view = 'Bookings'; app.search = ' Olivia '; app.status = 'confirmed'; app.date = '2026-11-15';
  app.cityFilter = '3'; app.page = 2;
  await app.loadView();
  const filters = { q: 'Olivia', date: '2026-11-15', status: 'confirmed', cityId: '3', tripId: '' };
  assert.deepEqual(plain(calls[0]), ['bookings', { ...filters, page: 2, pageSize: 15 }]);
  assert.equal(app.bookingTotal, 80); assert.equal(app.pageCount, 6); assert.equal(app.bookingPage.length, 1);
  app.sortBookings('passengers');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(calls[1]), ['allBookings', filters]);
  assert.equal(app.page, 1);
  assert.equal(app.bookingTotal, 16);
  assert.equal(app.bookingPage[0].passengerTotal, 1);
  app.changePage(2);
  assert.equal(app.bookingPage[0].passengerTotal, 16);
  assert.equal(calls.length, 2);
  app.sortBookings('passengers');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.page, 1);
  assert.equal(app.bookingPage[0].passengerTotal, 16);
  assert.deepEqual(plain(calls[2]), ['allBookings', filters]);
});

test('slower old searches cannot replace newer server results', async () => {
  const pending = [];
  const { app } = appFixture({ bookings: query => new Promise(resolve => pending.push({ query, resolve })) });
  app.view = 'Bookings'; app.search = 'old'; const first = app.loadView();
  app.search = 'new'; const second = app.loadView();
  pending[1].resolve({ items: [{ ...booking, id: 'new' }], total: 1 }); await second;
  pending[0].resolve({ items: [{ ...booking, id: 'old' }], total: 1 }); await first;
  assert.equal(app.bookings()[0].id, 'new');
});

test('logout ignores pending booking results and clears private operational data', async () => {
  let resolve;
  const { app } = appFixture({ bookings: () => new Promise(done => resolve = done) });
  app.view = 'Bookings'; const pending = app.loadView(); await app.signOut();
  resolve({ items: [booking], total: 1 }); await pending;
  assert.equal(app.profile(), null); assert.equal(app.bookings().length, 0); assert.equal(app.overview(), null);
});

test('catalog and account controls enforce admin roles and preview isolation before calling APIs', async () => {
  const { app, calls } = appFixture();
  app.profile.set({ ...profile, role: 'read_only' }); app.view = 'Trips'; app.openEditor();
  assert.equal(app.editorOpen(), false);
  await app.manageDriver({ id: '8', fullName: 'Driver', active: true }); assert.equal(calls.length, 0);
  app.profile.set(profile); app.busy.set(true); await app.manageDriver({ id: '8', fullName: 'Driver', active: true }); assert.equal(calls.length, 0); app.busy.set(false);
  app.preview(); app.view = 'Trips'; app.openEditor(); await app.manageDriver({ id: '8', fullName: 'Driver', active: true }); await app.loadView();
  assert.equal(calls.length, 0, 'Sample preview must not read or write live APIs');
});

test('status changes forward the revision; super admins can update another account', async () => {
  const { app, calls } = appFixture();
  app.selected.set(booking); app.nextStatus = 'completed'; app.reason = ' Checked with dispatch ';
  await app.updateStatus();
  assert.deepEqual(plain(calls.find(call => call[0] === 'status')), ['status', '2', 7, 'completed', 'Checked with dispatch']);
  await app.manageDriver({ id: '8', fullName: 'Driver', active: true });
  assert.deepEqual(plain(calls.find(call => call[0] === 'account')), ['account', '8', false]);
});

test('catalog editor preserves trip fields, converts CAD to cents and omits empty assignments', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('trips'); editor.allowed.set(true);
  editor.item.set({ id: '7', from_location_id: '1', to_location_id: '3', trip_date: '2026-11-15', departure_time: '08:30:00', driver_id: '4', vehicle_id: '2', fare_cents: 7599, status: 'open', active: true });
  editor.ngOnInit(); editor.values.driver_id = ''; editor.values.vehicle_id = ''; await editor.save();
  assert.deepEqual(plain(writes[0]), ['trips', { estimated_departure_at: null, from_location_id: '1', to_location_id: '3', trip_date: '2026-11-15', departure_time: '08:30', fare_cents: 7599, status: 'open' }, '7']);
  editor.allowed.set(false); await editor.save(); assert.equal(writes.length, 1);
});

test('stop edits map the selected owner', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const stop = new CatalogEditor(); stop.resource.set('stops'); stop.allowed.set(true);
  stop.item.set({ id: '3', name: 'Village', point_type: 'city', location_id: '9', address: 'Main St', active: true, is_default: true });
  stop.ngOnInit(); stop.selectMap({ placeId: 'test-place' }); await stop.save();
  assert.equal(writes[0][1].owner_id, '9'); assert.equal(writes[0][1].is_default, true);
  stop.values.street_address = ' 100 Main Street ';
  stop.values.meeting_instructions = ' Meet in the lobby ';
  await stop.save();
  assert.equal(writes[1][1].street_address, '100 Main Street');
  assert.equal(writes[1][1].meeting_instructions, 'Meet in the lobby');
  stop.changed('point_type'); assert.equal(stop.values.owner_id, '');
});

test('trip editor rejects fractional cents before calling the backend', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('trips'); editor.allowed.set(true); editor.ngOnInit();
  Object.assign(editor.values, { from_location_id: '1', to_location_id: '3', trip_date: '2026-11-15', departure_time: '08:30', fare_dollars: 75.999 });
  await editor.save(); assert.match(editor.error(), /two decimal places/); assert.equal(writes.length, 0);
  editor.values.fare_dollars = 75;
  await editor.save(); assert.equal(writes.length, 1); assert.equal('seat_capacity' in writes[0][1], false);
});

test('refresh loads one unified location catalog and separates the airport and city controls', async () => {
  const rows = [
    { id: '1', type: 'airport', name: 'Terrace', active: true },
    { id: '2', type: 'city', name: 'Kitimat', active: true },
    { id: '3', type: 'city', name: 'Prince Rupert', active: false },
  ];
  const resources = [];
  const { app } = appFixture({ catalog: async resource => { resources.push(resource); return resource === 'locations' ? rows : []; } });
  await app.refresh();
  assert.deepEqual(resources.sort(), ['locations', 'stops', 'vehicles']);
  assert.deepEqual(plain(app.airports()).map(row => row.id), ['1']);
  assert.deepEqual(plain(app.cities()).map(row => row.id), ['2', '3']);
  assert.equal(app.cities()[0].name, 'Kitimat');
});

test('trip labels resolve both directions from canonical endpoint locations', () => {
  const { app } = appFixture({});
  app.airports.set([{ id: '1', name: 'Terrace' }]);
  app.cities.set([{ id: '9', name: 'Kitimat' }]);
  assert.equal(app.tripName({ from_location_id: '1', to_location_id: '9' }), 'Terrace → Kitimat');
  assert.equal(app.tripName({ from_location_id: '9', to_location_id: '1' }), 'Kitimat → Terrace');
});

test('trip endpoint selectors infer location types and clear incompatible destinations', () => {
  const { CatalogEditor } = load('catalog-editor.ts', {});
  const editor = new CatalogEditor(); editor.resource.set('trips'); editor.ngOnInit();
  editor.airports.set([{ id: '1', name: 'Terrace', active: true }]);
  editor.cities.set([{ id: '9', name: 'Kitimat', active: true }, { id: '8', name: 'Prince Rupert', active: true }]);
  assert(!editor.fields.some(field => ['from_type', 'to_type'].includes(field.key)));
  Object.assign(editor.values, { from_location_id: '9', to_location_id: '8' });
  editor.changed('from_location_id');
  assert.equal(editor.values.from_location_id, '9');
  assert.equal(editor.values.to_location_id, '');
  assert.deepEqual(plain(editor.fields.find(field => field.key === 'to_location_id').options).map(option => option.value), ['1']);
  editor.values.to_location_id = '1'; editor.changed('from_location_id');
  assert.equal(editor.values.to_location_id, '1');
});

test('Google callback removes the authorization code from the URL and accepts the admin session', async () => {
  const calls = [];
  const browser = { location: { pathname: '/auth/callback', search: '?code=code&state=state' }, history: { replaceState: (...args) => calls.push(['clear', ...args]) } };
  const auth = { finishGoogle: async (code, state) => { calls.push(['finish', code, state]); return profile; } };
  const { App } = load('app.ts', {}, auth, {}, browser);
  const app = new App(); app.accept = async account => app.profile.set(account);
  await app.ngOnInit();
  assert.equal(calls[0][0], 'clear');
  assert.deepEqual(calls[1], ['finish', 'code', 'state']);
  assert.equal(app.profile().role, 'super_admin');
  assert.equal(app.checking(), false);
});

test('Google denial stays on sign-in and exposes retry without authenticating', async () => {
  const browser = { location: { pathname: '/auth/callback', search: '?error=access_denied&state=state' }, history: { replaceState() {} } };
  const { App } = load('app.ts', {}, { googleOptions: async () => ({ enabled: true }), finishGoogle: async () => { throw new Error('Must not authenticate'); } }, {}, browser);
  const app = new App(); await app.ngOnInit();
  assert.equal(app.profile(), null);
  assert.match(app.error(), /cancelled or declined/);
  assert.equal(app.googleEnabled(), true);
});

test('Google sign-in validates the navigation target and recovers when unavailable', async () => {
  const destinations = [];
  const browser = { location: { assign: url => destinations.push(url) } };
  const auth = { startGoogle: async () => ({ url: 'https://accounts.google.com/o/oauth2/v2/auth?state=test' }) };
  const { App } = load('app.ts', {}, auth, {}, browser);
  const app = new App(); await app.signInWithGoogle();
  assert.equal(destinations.length, 1);
  app.busy.set(false); auth.startGoogle = async () => ({ url: 'https://untrusted.invalid' });
  await app.signInWithGoogle();
  assert.equal(destinations.length, 1);
  assert.equal(app.busy(), false);
  assert.match(app.error(), /Unable to start/);
});

test('Google callback displays the actual account or session error instead of a generic failure', async () => {
  for (const message of ['No admin account is registered for this Google email.', 'Your admin account is inactive.', 'Google sign-in expired. Please try again.', 'Use a hyperlane.ca Google account or sebinalb@gmail.com.']) {
    const browser = { location: { pathname: '/auth/callback', search: '?code=code&state=state' }, history: { replaceState() {} } };
    const error = new HttpErrorResponse(); error.status = 401; error.error = { message };
    const auth = { finishGoogle: async () => { throw error; }, googleOptions: async () => ({ enabled: true }) };
    const { App } = load('app.ts', {}, auth, {}, browser);
    const app = new App(); await app.ngOnInit();
    assert.equal(app.error(), message);
    assert.equal(app.profile(), null);
  }
});

test('unified location form creates an airport or city through the locations API and locks type on edits', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  for (const type of ['airport', 'city']) {
    const editor = new CatalogEditor(); editor.resource.set('locations'); editor.defaultLocationType.set(type); editor.allowed.set(true); editor.ngOnInit();
    editor.values.name = '  New ' + type + '  '; editor.selectMap({ placeId: 'test-place' });
    await editor.save();
    assert.deepEqual(plain(writes.at(-1)), ['locations', { active: true, type, name: 'New ' + type, map: { placeId: 'test-place' } }, null]);
  }
  const editor = new CatalogEditor(); editor.resource.set('locations'); editor.allowed.set(true);
  editor.item.set({ id: '3', type: 'city', name: 'Kitimat', active: false, google_place_id: 'test-place' }); editor.ngOnInit();
  assert.equal(editor.fields.find(field => field.key === 'type').locked, true);
  await editor.save();
  assert.deepEqual(plain(writes.at(-1)), ['locations', { active: false, type: 'city', name: 'Kitimat', map: { placeId: 'test-place' } }, '3']);
});

test('location directory combines types, filters availability and searches pickup owners', () => {
  const { app } = appFixture(); app.view = 'Locations';
  app.airports.set([{ id: '1', type: 'airport', name: 'Terrace', active: true }]);
  app.cities.set([{ id: '2', type: 'city', name: 'Kitimat', active: false }]);
  app.stops.set([{ id: '3', point_type: 'city', location_id: '2', name: 'Town centre', active: true }]);
  assert.deepEqual(plain(app.filteredLocations).map(row => row.id), ['1', '2']);
  app.status = 'false'; assert.deepEqual(plain(app.filteredLocations).map(row => row.id), ['2']);
  app.selectLocations('stops'); app.search = ' kitimat ';
  assert.deepEqual(plain(app.filteredLocations).map(row => row.id), ['3']);
  assert.equal(app.locationStopCount('2'), 1);
  app.selectLocations('airports'); assert.equal(app.search, ''); assert.equal(app.status, '');
});

test('location creation stays available from pickup points and saved locations become visible without old filters', async () => {
  const { app } = appFixture({ catalog: async resource => resource === 'locations' ? [{ id: '9', type: 'city', name: 'New city', active: true }] : [] });
  app.view = 'Locations'; app.selectLocations('stops'); app.search = 'old';
  app.openEditor(null, 'locations');
  assert.equal(app.editorOpen(), true); assert.equal(app.editorResource(), 'locations');
  await app.catalogSaved();
  assert.equal(app.locationResource, 'locations'); assert.equal(app.search, '');
  assert.equal(app.filteredLocations[0].name, 'New city');
  app.profile.set({ ...profile, role: 'read_only' }); app.openEditor(null, 'locations');
  assert.equal(app.editorOpen(), false);
});

test('admin catalog models and status choices match Hyper Core schema columns and enums', () => {
  const schema = fs.readFileSync(path.join(__dirname, '../../hyper-core/database/schema.sql'), 'utf8');
  const source = ts.createSourceFile('admin-api.ts', fs.readFileSync(path.join(__dirname, '../src/app/admin-api.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  const declaration = name => source.statements.find(node => node.name?.text === name);
  const table = name => schema.match(new RegExp('CREATE TABLE `' + name + '` \\(([\\s\\S]*?)\\n\\) ENGINE'))[1];
  for (const [model, sqlTable, aliases] of [
    ['Trip', 'shuttle_trips', { fare_cents: 'fare' }],
    ['Vehicle', 'shuttle_vehicles', {}],
    ['Location', 'shuttle_locations', {}],
    ['PickupPoint', 'shuttle_pickup_points', {}],
  ]) {
    const columns = new Set([...table(sqlTable).matchAll(/^  `([^`]+)`/gm)].map(match => match[1]));
    const node = declaration(model);
    const members = [...node.members, ...(model === 'Trip' ? declaration('Journey').members : [])];
    for (const member of members) {
      if (model === 'Trip' && member.name.text === 'booking_count') {
        const repository = fs.readFileSync(path.join(__dirname, '../../hyper-core/src/app/modules/catalog/catalog.repository.ts'), 'utf8');
        assert(repository.includes('COUNT(*) FROM shuttle_bookings trip_bookings WHERE trip_bookings.trip_id=t.id) AS booking_count'), 'Booking totals must derive from the exact trip');
        continue;
      }
      if (model === 'Trip' && member.name.text === 'remaining_seats') {
        const repository = fs.readFileSync(path.join(__dirname, '../../hyper-core/src/app/modules/catalog/catalog.repository.ts'), 'utf8');
        assert(repository.includes('AS remaining_seats') && repository.includes('SUM(b.passenger_total)'), 'Remaining seats must be calculated from bookings');
        continue;
      }
      if (model === 'PickupPoint' && member.name.text === 'point_type') {
        const repository = fs.readFileSync(path.join(__dirname, '../../hyper-core/src/app/modules/catalog/catalog.repository.ts'), 'utf8');
        assert(repository.includes('stop_location.type AS point_type'), 'Pickup point type must derive from its location');
        continue;
      }
      assert(columns.has(aliases[member.name.text] || member.name.text), `${model}.${member.name.text} has no schema column or transport alias`);
    }
  }
  for (const [alias, sqlTable, column] of [
    ['TripStatus', 'shuttle_trips', 'status'], ['BookingStatus', 'shuttle_bookings', 'status'],
    ['PaymentStatus', 'shuttle_bookings', 'payment_status'], ['LocationType', 'shuttle_locations', 'type'],
  ]) {
    const dbValues = [...table(sqlTable).match(new RegExp('`' + column + '` enum\\(([^)]+)\\)'))[1].matchAll(/'([^']+)'/g)].map(match => match[1]).sort();
    const modelValues = declaration(alias).type.types.map(node => node.literal.text).sort();
    assert.deepEqual(modelValues, dbValues, alias + ' drifted from schema.sql');
  }
});

test('city filters and dashboard navigation work in both directions with endpoint IDs alone', () => {
  const { app } = appFixture(); app.demo.set(true); app.view = 'Trips';
  app.airports.set([{ id: '1', type: 'airport', name: 'Terrace', active: true }]);
  app.cities.set([{ id: '9', type: 'city', name: 'Kitimat', active: true }]);
  const common = { trip_date: '2030-01-01', departure_time: null, driver_id: null, vehicle_id: null, active: true, status: 'open', fare_cents: 6500 };
  const outbound = { ...common, id: '1', from_location_id: '1', to_location_id: '9' };
  const inbound = { ...common, id: '2', from_location_id: '9', to_location_id: '1' };
  app.trips.set([outbound, inbound, { ...common, id: '3', from_location_id: '1', to_location_id: '10' }]);
  app.cityFilter = '9';
  assert.deepEqual(plain(app.visibleTrips).map(row => row.id), ['1', '2']);
  app.bookings.set([outbound, inbound].map(trip => ({ ...trip, bookingNumber: trip.id, tripDate: trip.trip_date, departureTime: null, bookerName: 'Passenger' })));
  assert.equal(app.filteredBookings.length, 2);
  assert.equal(app.cityFor(inbound), '9');
  assert.equal(app.tripName(inbound), 'Kitimat → Terrace');
  app.airports.set([]); assert.equal(app.tripName(outbound), 'Location #1 → Kitimat');
});

test('pickup editor submits only supported fields and ignores removed legacy address on edit', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('stops'); editor.allowed.set(true);
  editor.item.set({ id: '4', point_type: 'city', location_id: '9', name: 'Town centre', address: null, is_default: false, active: true, google_place_id: 'test-place' });
  editor.ngOnInit(); await editor.save();
  assert.deepEqual(plain(writes[0]), ['stops', { active: true, name: 'Town centre', point_type: 'city', owner_id: '9', is_default: false, map: { placeId: 'test-place' } }, '4']);
});

test('Google Places resolves a durable precise place reference and supports point searches', async () => {
  const requests = [], fields = [];
  const library = {
    AutocompleteSessionToken: class {},
    AutocompleteSuggestion: { fetchAutocompleteSuggestions: async request => { requests.push(request); return { suggestions: [{ placePrediction: { placeId: '1' } }, {}] }; } },
  };
  const { GooglePlaces } = load('google-places.ts', {}, {}, {}, { google: { maps: { importLibrary: async () => library } } });
  const places = new GooglePlaces(); const token = await places.session();
  assert.equal((await places.search('Terrace', 'airport', token)).length, 1);
  await places.search('Prince', 'city', token);
  assert.deepEqual(plain(requests[0].includedPrimaryTypes), ['airport']);
  assert.deepEqual(plain(requests[1].includedPrimaryTypes), ['(cities)']);
  assert.equal(requests[0].includedRegionCodes, undefined);
  assert.equal(requests[0].region, 'ca');
  assert(requests.every(request => request.sessionToken === token));
  await places.search('Hotel', 'point', token);
  assert.equal(requests[2].includedPrimaryTypes, undefined);
  const selection = await places.selection({ placeId: 'city-place', mainText: { text: 'Prince Rupert' }, toPlace: () => ({ displayName: 'Prince Rupert, BC, Canada', location: { lat: () => 54.315, lng: () => -130.32 }, fetchFields: async options => fields.push(options) }) });
  assert.deepEqual(plain(selection), { name: 'Prince Rupert', placeId: 'city-place', latitude: 54.315, longitude: -130.32 });
  assert.deepEqual(plain(fields), [{ fields: ['displayName', 'location'] }]);
  await assert.rejects(places.selection({ placeId: 'no-pin', toPlace: () => ({ fetchFields: async () => {} }) }), /precise map location/);
});

test('location autocomplete ignores stale searches, selects the name and starts a new billing session', async () => {
  let first, started;
  const entered = new Promise(resolve => started = resolve);
  let tokens = 0;
  const prediction = { placeId: 'new', mainText: { text: 'Prince Rupert' } };
  const places = { configured: true, session: async () => ({ id: ++tokens }), search: query => query === 'Old' ? new Promise(resolve => { first = resolve; started(); }) : Promise.resolve([prediction]), selection: async () => ({ name: 'Prince Rupert', placeId: 'new' }) };
  const { LocationNameInput } = load('location-name-input.ts', places);
  const input = new LocationNameInput(); const changed = []; input.registerOnChange(value => changed.push(value));
  input.typed('Old'); clearTimeout(input.timer); const old = input.search('Old', input.version);
  await entered;
  input.typed('Prince'); clearTimeout(input.timer); await input.search('Prince', input.version);
  first([{ placeId: 'old' }]); await old;
  assert.equal(input.suggestions()[0].placeId, 'new');
  await input.choose(prediction);
  assert.equal(input.value, 'Prince Rupert'); assert.equal(changed.at(-1), 'Prince Rupert');
  assert.equal(input.selected(), true); assert.equal(input.token, undefined);
  input.ngOnDestroy();
});

test('manual entry remains usable during place search failures and old selections cannot replace later edits', async () => {
  let finish;
  const places = { configured: true, session: async () => ({}), search: async () => { throw new Error('quota'); }, selection: () => new Promise(resolve => finish = resolve) };
  const { LocationNameInput } = load('location-name-input.ts', places);
  const input = new LocationNameInput(); const changed = []; input.registerOnChange(value => changed.push(value));
  input.typed('Kitimat'); clearTimeout(input.timer); await input.search('Kitimat', input.version);
  assert.match(input.message(), /manually/); assert.equal(changed.at(-1), 'Kitimat');
  const selection = input.choose({ placeId: 'old' });
  input.typed('Custom town'); clearTimeout(input.timer); finish({ name: 'Old selection', placeId: 'old' }); await selection;
  assert.equal(input.value, 'Custom town'); assert.equal(changed.at(-1), 'Custom town');
  input.ngOnDestroy();
});

test('catalog save waits for a selected Google place name to finish loading', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('locations'); editor.allowed.set(true); editor.ngOnInit(); editor.values.name = 'Prince';
  editor.placeSelecting.set(true); await editor.save(); assert.equal(writes.length, 0);
  editor.values.name = 'Prince Rupert'; editor.selectMap({ placeId: 'test-place' }); editor.placeSelecting.set(false); await editor.save();
  assert.equal(writes[0][1].name, 'Prince Rupert');
});

test('autocomplete supports keyboard selection and manual input when no Maps key is configured', async () => {
  const { LocationNameInput } = load('location-name-input.ts', { configured: false });
  const input = new LocationNameInput(); const changed = []; input.registerOnChange(value => changed.push(value));
  input.typed('Prince Rupert'); assert.equal(changed.at(-1), 'Prince Rupert'); assert.match(input.message(), /manually/);
  input.suggestions.set([{ placeId: '1' }, { placeId: '2' }]);
  const event = key => ({ key, preventDefault() {}, stopPropagation() {} });
  input.key(event('ArrowUp')); assert.equal(input.activeIndex, 1);
  input.key(event('ArrowDown')); assert.equal(input.activeIndex, 0);
  let selected; input.choose = prediction => selected = prediction.placeId;
  input.key(event('Enter')); assert.equal(selected, '1');
  input.key(event('Escape')); assert.equal(input.suggestions().length, 0);
  input.ngOnDestroy();
});

test('place search diagnostics identify setup, authentication and quota failures without exposing credentials', () => {
  const { placeSearchMessage } = load('google-places.ts');
  assert.match(placeSearchMessage({ code: 'MISSING_KEY' }), /not configured/);
  assert.match(placeSearchMessage({ code: 'SCRIPT_LOAD_FAILED' }), /could not load/);
  assert.match(placeSearchMessage({ code: 'AUTH_FAILED' }), /denied/);
  assert.match(placeSearchMessage({ code: 'REQUEST_DENIED' }), /allowed websites/);
  assert.match(placeSearchMessage({ message: 'This API project is not authorized to use this API' }), /denied/);
  assert.match(placeSearchMessage({ code: 'RESOURCE_EXHAUSTED' }), /quota/);
  assert(!placeSearchMessage({ message: 'Secret example-key in https://provider.example?key=example-key' }).includes('example-key'));
});

test('Maps SDK authentication callback reports the cause and does not retry a rejected key', async () => {
  let loads = 0, removed = 0;
  const browser = {};
  browser.document = {
    createElement: () => ({ remove: () => removed++ }),
    head: { appendChild: () => { loads++; browser.gm_authFailure(); } },
  };
  const { GooglePlaces } = load('google-places.ts', {}, {}, {}, browser);
  const places = new GooglePlaces();
  await assert.rejects(places.session(), error => error.code === 'AUTH_FAILED');
  await assert.rejects(places.session(), error => error.code === 'AUTH_FAILED');
  assert.equal(loads, 1); assert.equal(removed, 1);
  assert.equal(browser.hyperlaneMapsReady, undefined);
});

test('Maps SDK script failures clean up and permit a subsequent retry', async () => {
  let removed = 0;
  const browser = { document: { createElement: () => ({ remove: () => removed++ }), head: { appendChild: script => script.onerror() } } };
  const { GooglePlaces } = load('google-places.ts', {}, {}, {}, browser);
  const places = new GooglePlaces();
  await assert.rejects(places.session(), error => error.code === 'SCRIPT_LOAD_FAILED');
  assert.equal(removed, 1); assert.equal(browser.gm_authFailure, undefined);
  browser.google = { maps: { importLibrary: async () => ({ AutocompleteSessionToken: class {} }) } };
  assert(await places.session());
});

test('location and pickup type dropdowns put City first, and mixed trip selectors list cities first', () => {
  const { CatalogEditor } = load('catalog-editor.ts', {});
  for (const resource of ['locations', 'stops']) {
    const editor = new CatalogEditor(); editor.resource.set(resource); editor.ngOnInit();
    const key = resource === 'locations' ? 'type' : 'point_type';
    assert.deepEqual(plain(editor.fields.find(field => field.key === key).options).map(row => row.value), ['city', 'airport']);
    assert.equal(editor.values[key], 'city');
  }
  const trip = new CatalogEditor(); trip.resource.set('trips');
  trip.cities.set([{ id: '9', type: 'city', name: 'Kitimat', active: true }]);
  trip.airports.set([{ id: '1', type: 'airport', name: 'Terrace', active: true }]); trip.ngOnInit();
  assert.deepEqual(plain(trip.fields.find(field => field.key === 'from_location_id').options).map(row => row.value), ['9', '1']);
});

test('pickup points can be created directly from either a city or an airport row', async () => {
  for (const type of ['city', 'airport']) {
    const location = { id: type === 'city' ? '9' : '1', type, name: type === 'city' ? 'Kitimat' : 'Terrace', active: true };
    const { app } = appFixture(); app.view = 'Locations'; app.openPickupPoint(location);
    assert.equal(app.editorOpen(), true); assert.equal(app.editorResource(), 'stops');
    assert.equal(app.pickupLocation().id, location.id);
    const writes = [];
    const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
    const editor = new CatalogEditor(); editor.resource.set('stops'); editor.allowed.set(true); editor.pickupLocation.set(app.pickupLocation()); editor.ngOnInit();
    editor.values.name = 'Meeting point'; editor.selectMap({ placeId: 'test-place' }); await editor.save();
    assert.deepEqual(plain(writes[0][1]), { active: true, name: 'Meeting point', point_type: type, owner_id: location.id, is_default: false, map: { placeId: 'test-place' } });
  }
});

test('City defaults preserve an existing airport pickup owner and read-only accounts cannot add pickup points', () => {
  const { CatalogEditor } = load('catalog-editor.ts', {});
  const editor = new CatalogEditor(); editor.resource.set('stops');
  editor.item.set({ id: '7', location_id: '1', point_type: 'airport', name: 'Arrivals', active: true, is_default: true }); editor.ngOnInit();
  assert.equal(editor.values.point_type, 'airport'); assert.equal(editor.values.owner_id, '1');
  const { app } = appFixture(); app.profile.set({ ...profile, role: 'read_only' });
  app.openPickupPoint({ id: '9', type: 'city', name: 'Kitimat', active: true });
  assert.equal(app.editorOpen(), false); assert.equal(app.pickupLocation(), null);
});

test('trip editor defaults to draft and clears local delay estimates without sending active', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor();
  editor.resource.set('trips'); editor.allowed.set(true); editor.ngOnInit();
  assert.equal(editor.values.status, 'draft');
  assert.deepEqual(plain(editor.tripStatusChoices), ['draft','open']);
  Object.assign(editor.values, { from_location_id:'1', to_location_id:'2', trip_date:'2030-01-01', departure_time:'07:00', fare_dollars:50, estimated_departure_at:'2030-01-01T08:00' });
  await editor.save();
  assert.equal(writes[0][1].active, undefined);
  assert.equal(writes[0][1].estimated_departure_at, '2030-01-01T08:00');
  editor.values.estimated_departure_at = '';
  await editor.save();
  assert.equal(writes[1][1].estimated_departure_at, null);
});


test('driver form creates an account and prevents duplicate submissions', async () => {
  let finish;
  const calls = [];
  const { DriverEditor } = load('driver-editor.ts', { createDriver: input => { calls.push(plain(input)); return new Promise(resolve => { finish = resolve; }); } });
  const form = new DriverEditor();
  form.allowed = () => true;
  form.fullName = ' Jane Driver ';
  form.email = ' JANE@example.com ';
  form.phone = '+12505550123';
  const saving = form.save();
  await form.save();
  assert.deepEqual(calls, [{ fullName: 'Jane Driver', email: 'jane@example.com', phone: '+12505550123' }]);
  finish({ id: '42' }); await saving;
  assert.equal(form.busy(), false);
});

test('driver form prevents unauthorized writes and retains input after a failed save', async () => {
  let calls = 0;
  const { DriverEditor } = load('driver-editor.ts', { createDriver: async () => { calls++; throw new Error('network'); } });
  const form = new DriverEditor();
  form.allowed = () => false;
  await form.save(); assert.equal(calls, 0);
  form.allowed = () => true;
  form.fullName = 'Jane Driver'; form.email = 'jane@example.com'; form.phone = '+12505550123';
  await form.save();
  assert.equal(calls, 1); assert.equal(form.fullName, 'Jane Driver');
  assert.match(form.error(), /could not be created/); assert.equal(form.busy(), false);
});


test('trip header sorting toggles direction, resets pagination and preserves filters', async () => {
  const { app, calls } = appFixture({ trips: async query => { calls.push(['trips', query]); return { items: [], total: 0 }; } });
  app.view = 'Trips'; app.page = 3; app.status = 'open'; app.search = 'Kitimat';
  app.sortTrips('driver'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[0][1].sort, 'driver'); assert.equal(calls[0][1].order, 'asc');
  assert.equal(calls[0][1].page, 1); assert.equal(calls[0][1].status, 'open'); assert.equal(calls[0][1].q, 'Kitimat');
  app.sortTrips('driver'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1][1].order, 'desc');
  app.sortTrips('bookings'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[2][1].sort, 'bookings'); assert.equal(calls[2][1].order, 'asc');
});

test('review status changes allow an empty reason and API omits blank reasons', async () => {
  const { app, calls } = appFixture();
  app.selected.set(booking); app.nextStatus = 'completed'; app.reason = '   ';
  await app.updateStatus();
  assert.equal(app.notice.message(), 'Status update to Completed for the passenger');
  assert.deepEqual(plain(calls.find(call => call[0] === 'status')), ['status', '2', 7, 'completed', null]);
  const writes = [];
  const { AdminApi } = load('admin-api.ts', {}, { write: async (...args) => writes.push(args) }, {});
  for (const reason of [undefined, '', '   ']) await new AdminApi().updateBookingStatus('2', 7, 'completed', reason);
  for (const write of writes) assert.deepEqual(plain(write), ['/admin/bookings/2/status', { revision: 7, status: 'completed' }, 'PATCH']);
});

test('inline booking status writes once with the revision and restores selection on failure', async () => {
  let finish;
  const writes = [];
  const { app } = appFixture({ updateBookingStatus: (...args) => { writes.push(args); return new Promise(resolve => finish = resolve); } });
  app.view = 'Bookings';
  const select = { value: 'completed' };
  const pending = app.changeBookingStatus({ ...booking, bookerName: ' Sebin Albert ' }, { target: select });
  assert.equal(select.value, 'confirmed'); assert.equal(app.bookingStatusSaving(), '2');
  select.value = 'completed'; await app.changeBookingStatus(booking, { target: select });
  assert.deepEqual(plain(writes), [['2', 7, 'completed']]);
  finish(); await pending;
  assert.equal(app.bookingStatusSaving(), null);
  assert.equal(app.notice.message(), 'Status update to Completed for Sebin Albert');
  const failed = appFixture({ updateBookingStatus: async () => { throw new Error('conflict'); } }).app;
  failed.view = 'Bookings'; select.value = 'cancelled';
  await failed.changeBookingStatus(booking, { target: select });
  assert.equal(select.value, booking.status); assert.equal(failed.busy(), false); assert.match(failed.error(), /could not be saved/);
});

test('inline booking status blocks read-only users, previews and invalid transitions', async () => {
  const { app, calls } = appFixture(); app.view = 'Bookings';
  app.profile.set({ ...profile, role: 'read_only' });
  await app.changeBookingStatus(booking, { target: { value: 'completed' } });
  app.profile.set(profile);
  await app.changeBookingStatus(booking, { target: { value: 'pending_payment' } });
  app.preview(); await app.changeBookingStatus(booking, { target: { value: 'completed' } });
  assert.equal(calls.length, 0);
});


test('catalog saves require a map selection and preserve it when editing an existing place', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('locations'); editor.allowed.set(true); editor.ngOnInit();
  editor.values.name = 'Kitimat'; await editor.save();
  assert.equal(writes.length, 0); assert.match(editor.error(), /precise map location/);
  editor.selectMap({ placeId: 'kitimat-place' }); await editor.save();
  assert.deepEqual(plain(writes[0][1].map), { placeId: 'kitimat-place' });
  editor.item.set({ id: '9', name: 'Kitimat', type: 'city', active: true, google_place_id: 'kitimat-place' });
  editor.ngOnInit(); await editor.save();
  assert.deepEqual(plain(writes[1][1].map), { placeId: 'kitimat-place' });
  editor.selectMap(null); await editor.save(); assert.equal(writes.length, 2);
});

test('independent coordinates replace Google references and require both valid values', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('stops'); editor.allowed.set(true); editor.ngOnInit();
  Object.assign(editor.values, { name: 'Hotel entrance', owner_id: '9', point_type: 'city' });
  editor.selectMap({ placeId: 'hotel-place' }); editor.mapLatitude = 54.05; editor.coordinatesChanged();
  await editor.save(); assert.equal(writes.length, 0);
  editor.mapLongitude = -128.65; await editor.save();
  assert.deepEqual(plain(writes[0][1].map), { latitude: 54.05, longitude: -128.65 });
  editor.mapLatitude = 91; await editor.save(); assert.equal(writes.length, 1);
  editor.changed('owner_id'); assert.equal(editor.mapReady, false);
});

test('autocomplete emits a place reference and invalidates it when the name is edited', async () => {
  const { LocationNameInput } = load('location-name-input.ts', { configured: false, selection: async () => ({ name: 'Airport', placeId: 'airport-place', latitude: 54.46, longitude: -128.58 }) });
  const field = new LocationNameInput(); const references = [];
  field.mapSelected.emit = value => references.push(plain(value));
  await field.choose({ placeId: 'airport-place' });
  assert.deepEqual(references[0], { placeId: 'airport-place', latitude: 54.46, longitude: -128.58 });
  field.typed('Another airport'); field.ngOnDestroy();
  assert.equal(references.at(-1), null);
});


test('pickup place selection saves both the Google reference and autofilled coordinates', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', { saveCatalog: async (...args) => writes.push(args) });
  const editor = new CatalogEditor(); editor.resource.set('stops'); editor.allowed.set(true); editor.ngOnInit();
  Object.assign(editor.values, { name: 'Hotel entrance', point_type: 'city', owner_id: '9' });
  editor.selectMap({ placeId: 'hotel-place', latitude: 54.05, longitude: -128.65 });
  assert.equal(editor.mapLatitude, 54.05); assert.equal(editor.mapLongitude, -128.65);
  await editor.save();
  assert.deepEqual(plain(writes[0][1].map), { placeId: 'hotel-place', latitude: 54.05, longitude: -128.65 });
  editor.useManualPin();
  assert.equal(editor.coordinatesEditing, true);
  assert.equal(editor.mapPlaceId, 'hotel-place'); assert.equal(editor.mapLatitude, 54.05); assert.equal(editor.mapLongitude, -128.65);
  assert.equal(editor.mapReady, true);
  editor.mapLatitude = 54.06; editor.coordinatesChanged(); await editor.save();
  assert.deepEqual(plain(writes[1][1].map), { latitude: 54.06, longitude: -128.65 });
});

test('editing a pickup point looks up its name and parent location when coordinates are missing', async () => {
  const requests = [], writes = [];
  const token = {};
  const coordinates = { latitude: 54.05, longitude: -128.65 };
  const { CatalogEditor } = load('catalog-editor.ts', {
    session: async () => token,
    search: async (...args) => { requests.push(['search', ...args]); return [{ placeId: 'hotel-place' }]; },
    selection: async prediction => ({ name: 'Hotel entrance', placeId: prediction.placeId, ...coordinates }),
    coordinates: async placeId => { requests.push(['coordinates', placeId]); return coordinates; },
    saveCatalog: async (...args) => writes.push(args),
  });
  const editor = new CatalogEditor();
  editor.resource.set('stops'); editor.allowed.set(true);
  editor.cities.set([{ id: '9', type: 'city', name: 'Kitimat', active: true }]);
  const item = { id: '4', name: 'Hotel pickup', location_id: '9', point_type: 'city', active: true };
  editor.item.set(item);
  editor.ngOnInit();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, [['search', 'Hotel pickup, Kitimat', 'point', token]]);
  assert.equal(editor.values.name, item.name);
  assert.equal(editor.mapLatitude, coordinates.latitude);
  assert.equal(editor.mapLongitude, coordinates.longitude);
  await editor.save();
  assert.deepEqual(plain(writes[0][1].map), { placeId: 'hotel-place', ...coordinates });

  editor.item.set({ ...item, google_place_id: 'hotel-place' });
  editor.ngOnInit();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.slice(1), [['coordinates', 'hotel-place']]);
  assert.equal(editor.mapLatitude, coordinates.latitude);
  assert.equal(editor.mapLongitude, coordinates.longitude);

  editor.item.set({ ...item, latitude: 54.06, longitude: -128.66 });
  editor.ngOnInit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.equal(editor.mapLatitude, 54.06);
  assert.equal(editor.mapLongitude, -128.66);
});


test('pickup point editor prefills the map search and retries the saved text after a failed place lookup', async () => {
  const queries = [];
  const { CatalogEditor } = load('catalog-editor.ts', {
    coordinates: async () => { throw new Error('Place unavailable'); },
    session: async () => ({}),
    search: async (query, type) => {
      queries.push([query, type]);
      return query === 'Hotel pickup' ? [{ placeId: 'new-place' }] : [];
    },
    selection: async prediction => ({ name: 'Hotel entrance', placeId: prediction.placeId, latitude: 54.05, longitude: -128.65 }),
  });
  const editor = new CatalogEditor();
  editor.resource.set('stops');
  editor.cities.set([{ id: '9', name: 'Kitimat' }]);
  editor.item.set({ id: '4', name: 'Hotel pickup', location_id: '9', point_type: 'city', google_place_id: 'old-place' });
  editor.ngOnInit();
  assert.equal(editor.mapSearch, 'Hotel pickup');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(queries, [['Hotel pickup, Kitimat', 'point'], ['Hotel pickup', 'point']]);
  assert.equal(editor.mapLatitude, 54.05);
  assert.equal(editor.mapLongitude, -128.65);
  assert.equal(editor.mapPlaceId, 'new-place');
  assert.equal(editor.coordinatesUnavailable(), false);
});

test('reopening a Google-selected location restores and saves both coordinates with the Place ID', async () => {
  const writes = [];
  const { CatalogEditor } = load('catalog-editor.ts', {
    saveCatalog: async (...args) => writes.push(args),
    coordinates: async id => {
      assert.equal(id, 'city-place');
      return { latitude: 54.05, longitude: -128.65 };
    },
  });
  const editor = new CatalogEditor();
  editor.resource.set('locations');
  editor.allowed.set(true);
  editor.item.set({ id: '9', name: 'Kitimat', type: 'city', active: true, google_place_id: 'city-place' });
  editor.ngOnInit();
  editor.ngAfterViewInit();
  await new Promise(resolve => setImmediate(resolve));
  editor.useManualPin();
  assert.equal(editor.mapLatitude, 54.05);
  assert.equal(editor.mapLongitude, -128.65);
  assert.equal(editor.mapPlaceId, 'city-place');
  await editor.save();
  assert.deepEqual(plain(writes[0][1].map), { placeId: 'city-place', latitude: 54.05, longitude: -128.65 });
});

test('editing a location without a pin searches by its saved name and saves the match', async () => {
  const requests = [], writes = [];
  const token = {};
  const prediction = { placeId: 'airport-place' };
  const { CatalogEditor } = load('catalog-editor.ts', {
    session: async () => token,
    search: async (...args) => { requests.push(args); return [prediction]; },
    selection: async result => {
      assert.equal(result, prediction);
      return { name: 'Terrace Airport', placeId: 'airport-place', latitude: 54.46, longitude: -128.58 };
    },
    saveCatalog: async (...args) => writes.push(args),
  });
  const editor = new CatalogEditor();
  editor.resource.set('locations'); editor.allowed.set(true);
  const item = { id: '7', name: 'YXT Airport', type: 'airport', active: true };
  editor.item.set(item);
  editor.ngOnInit();
  assert.equal(editor.loadingCoordinates(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, [['YXT Airport', 'airport', token]]);
  assert.equal(editor.values.name, item.name);
  assert.equal(editor.loadingCoordinates(), false);
  assert.equal(editor.mapLatitude, 54.46);
  assert.equal(editor.mapLongitude, -128.58);
  await editor.save();
  assert.deepEqual(plain(writes[0][1].map), { placeId: 'airport-place', latitude: 54.46, longitude: -128.58 });

  editor.item.set({ ...item, latitude: 0, longitude: -128 });
  editor.ngOnInit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(editor.mapLatitude, 0);
  assert.equal(editor.mapLongitude, -128);
});

test('a late location match cannot replace manually entered coordinates', async () => {
  let resolveSelection;
  const { CatalogEditor } = load('catalog-editor.ts', {
    session: async () => ({}),
    search: async () => [{ placeId: 'city-place' }],
    selection: () => new Promise(resolve => { resolveSelection = resolve; }),
  });
  const editor = new CatalogEditor();
  editor.resource.set('locations');
  editor.item.set({ id: '9', name: 'Kitimat', type: 'city' });
  editor.ngOnInit();
  await new Promise(resolve => setImmediate(resolve));
  editor.mapLatitude = 54.04;
  editor.mapLongitude = -128.64;
  editor.coordinatesChanged();
  resolveSelection({ placeId: 'city-place', latitude: 54.05, longitude: -128.65 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(editor.loadingCoordinates(), false);
  assert.equal(editor.mapPlaceId, '');
  assert.equal(editor.mapLatitude, 54.04);
  assert.equal(editor.mapLongitude, -128.64);
});
