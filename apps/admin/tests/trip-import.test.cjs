const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const Excel = require('exceljs');
const filename = path.join(__dirname, '../src/app/trip-import-excel.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const loaded = new Module(filename, module); loaded.filename = filename; loaded.paths = module.paths; loaded._compile(compiled, filename);
const { readTripWorkbook, createTripTemplate, tripColumns } = loaded.exports;
const refs = { locations: [{ id: '1', name: 'Airport', type: 'airport', active: true }, { id: '2', name: 'Kitimat', type: 'city', active: true }], drivers: [{ id: '7', fullName: 'Driver', active: true }], vehicles: [{ id: '8', unit_number: 'Van', active: true, passenger_capacity: 10 }] };
const bytes = buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
async function fixture(rows, headers = tripColumns) {
  const book = new Excel.Workbook(); const sheet = book.addWorksheet('Trips'); sheet.addRow(headers); rows.forEach(row => sheet.addRow(row));
  return bytes(await book.xlsx.writeBuffer());
}

test('template contains a blank Trips sheet, separate examples, instructions and live reference sheets', async () => {
  const buffer = await createTripTemplate(refs);
  const book = new Excel.Workbook(); await book.xlsx.load(buffer);
  assert.deepEqual(book.getWorksheet('Trips').getRow(1).values.slice(1), tripColumns);
  assert.equal(book.getWorksheet('Trips').actualRowCount, 1);
  assert.equal(book.getWorksheet('Examples').actualRowCount, 3);
  assert.equal(book.getWorksheet('Locations').getCell('A3').value, 'Kitimat');
  assert(book.getWorksheet('Instructions'));
  const parsed = await readTripWorkbook(bytes(buffer), refs);
  assert.equal(parsed.trips.length, 0); assert.match(parsed.errors[0], /at least one trip/);
});

test('Excel rows resolve location names, normalize CAD cents and optional assignments and default to draft', async () => {
  const parsed = await readTripWorkbook(await fixture([['Kitimat', 'Airport', '2030-01-15', '07:30', 65.25, '', 7, 8], ['Airport', 'Kitimat', '2030-01-15', '12:00', 65, 'open']]), refs);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.trips[0], { from_location_id: '2', to_location_id: '1', trip_date: '2030-01-15', departure_time: '07:30', fare_cents: 6525, status: 'draft', driver_id: '7', vehicle_id: '8' });
  assert.equal(parsed.trips[1].driver_id, undefined);
});

test('Excel numeric dates and times import without converting local service time', async () => {
  const serial = (Date.UTC(2030, 0, 15) - Date.UTC(1899, 11, 30)) / 86400000;
  const parsed = await readTripWorkbook(await fixture([['Kitimat', 'Airport', serial, 7.5 / 24, 65, 'draft']]), refs);
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.trips[0].trip_date, '2030-01-15'); assert.equal(parsed.trips[0].departure_time, '07:30');
});

test('location-name matching ignores capitalization and spacing, rejects ambiguity and detects equivalent duplicate names', async () => {
  const parsed = await readTripWorkbook(await fixture([['  kItImAt ', ' AIRPORT  ', '2030-01-15', '07:30', 65], ['Kitimat', 'Airport', '2030-01-15', '07:30', 65]]), refs);
  assert.equal(parsed.trips.length, 1); assert.equal(parsed.trips[0].from_location_id, '2');
  assert.match(parsed.errors[0], /Duplicate/);
  const ambiguous = await readTripWorkbook(await fixture([['Kitimat', 'Airport', '2030-01-15', '07:30', 65]]), { ...refs, locations: [...refs.locations, { id: '3', name: ' kitimat ', type: 'city', active: true }] });
  assert.match(ambiguous.errors[0], /multiple active locations/);
  const missing = await readTripWorkbook(await fixture([['Unknown city', 'Airport', '2030-01-15', '07:30', 65]]), refs);
  assert.match(missing.errors[0], /from_location: "Unknown city" is not an active location/);
});

test('row diagnostics reject formulas, invalid dates/fares, duplicate departures and inactive resources', async () => {
  const good = ['Kitimat', 'Airport', '2030-01-15', '07:30', 65, 'draft'];
  const rows = [good, good, ['Kitimat', 'Airport', '2030-02-30', '07:30', 65], ['Kitimat', 'Airport', '2030-01-15', '25:00', 65], ['Kitimat', 'Airport', '2030-01-15', '08:30', 65.255], ['Kitimat', 'Airport', '2030-01-15', '09:30', { formula: '10+20', result: 30 }], ['Kitimat', 'Airport', '2030-01-15', '10:30', 65, 'completed'], ['Kitimat', 'Airport', '2030-01-15', '11:30', 65, 'draft', 999]];
  const parsed = await readTripWorkbook(await fixture(rows), refs);
  assert.equal(parsed.trips.length, 1); assert.equal(parsed.errors.length, 7); assert.match(parsed.errors[0], /Row 3: Duplicate/);
  const inactive = await readTripWorkbook(await fixture([good]), { ...refs, locations: refs.locations.map(row => ({ ...row, active: false })) });
  assert.match(inactive.errors[0], /not an active location/);
});

test('invalid headers, non-workbooks and oversized batches fail safely', async () => {
  await assert.rejects(readTripWorkbook(new ArrayBuffer(0), refs), /valid .xlsx/);
  await assert.rejects(readTripWorkbook(await fixture([], ['wrong']), refs), /Missing column/);
  const parsed = await readTripWorkbook(await fixture(Array.from({ length: 501 }, () => ['Kitimat', 'Airport', '2030-01-15', '07:30', 65])), refs);
  assert(parsed.errors.some(error => /at most 500/.test(error)));
});
