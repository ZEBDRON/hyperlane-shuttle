import type { CellValue, Workbook } from 'exceljs';
import type { Driver, Location, Vehicle } from './admin-api';

export const tripColumns = ['from_location', 'to_location', 'trip_date', 'departure_time', 'fare_cad', 'status', 'driver_id', 'vehicle_id'];
export interface ImportReferences { locations: Location[]; drivers: Driver[]; vehicles: Vehicle[] }
export interface ImportedTrip extends Record<string, unknown> {
  from_location_id: string; to_location_id: string; trip_date: string; departure_time: string;
  fare_cents: number; status: 'draft' | 'open'; driver_id?: string; vehicle_id?: string;
}

async function workbook() {
  const excel = await import('exceljs');
  return new (excel.default?.Workbook ?? excel.Workbook)();
}

function text(value: CellValue): string {
  if (value == null) return '';
  if (typeof value === 'object') throw new Error('Use plain values, not formulas, links or rich text');
  return String(value).trim();
}

function date(value: CellValue, time = false): string {
  if (value instanceof Date) return value.toISOString().slice(time ? 11 : 0, time ? 16 : 10);
  if (typeof value === 'number') {
    const converted = new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000));
    return converted.toISOString().slice(time ? 11 : 0, time ? 16 : 10);
  }
  return text(value);
}

function locationByName(value: CellValue, column: string, locations: Location[]) {
  const name = text(value);
  const normalized = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
  const matches = locations.filter(location => location.active && normalized(location.name) === normalized(name));
  if (!matches.length) throw new Error(`${column}: "${name}" is not an active location. Copy the name from the Locations sheet`);
  if (matches.length > 1) throw new Error(`${column}: "${name}" matches multiple active locations. Give them distinct names in the directory first`);
  return matches[0];
}

// Check the ZIP directory before ExcelJS expands the workbook in browser memory.
function checkArchive(buffer: ArrayBuffer) {
  const bytes = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= Math.max(0, buffer.byteLength - 65557) && bytes.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || bytes.getUint32(end, true) !== 0x06054b50) throw new Error('Choose a valid .xlsx workbook');
  const entries = bytes.getUint16(end + 10, true);
  let offset = bytes.getUint32(end + 16, true), expanded = 0;
  if (entries > 1000) throw new Error('Workbook has too many internal files');
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || bytes.getUint32(offset, true) !== 0x02014b50) throw new Error('Workbook archive is invalid');
    expanded += bytes.getUint32(offset + 24, true);
    if (expanded > 20 * 1024 * 1024) throw new Error('Workbook is too large when expanded');
    offset += 46 + bytes.getUint16(offset + 28, true) + bytes.getUint16(offset + 30, true) + bytes.getUint16(offset + 32, true);
  }
}

export async function readTripWorkbook(buffer: ArrayBuffer, references: ImportReferences) {
  checkArchive(buffer);
  const book = await workbook();
  await book.xlsx.load(buffer);
  const sheet = book.getWorksheet('Trips');
  if (!sheet) throw new Error('The workbook must contain a sheet named Trips');
  if (sheet.rowCount > 10000 || sheet.columnCount > 32) throw new Error('Use the template, with at most 500 trips');
  const headers: string[] = [];
  sheet.getRow(1).eachCell((cell, column) => { headers[column - 1] = text(cell.value).toLowerCase(); });
  for (const column of tripColumns.slice(0, 5)) if (!headers.includes(column)) throw new Error(`Missing column: ${column}`);
  const populated = headers.filter(Boolean);
  if (new Set(populated).size !== populated.length || populated.some(header => !tripColumns.includes(header))) throw new Error('Use the template column names without extra or duplicate columns');
  const trips: ImportedTrip[] = [], errors: string[] = [], seen = new Set<string>();
  let records = 0;
  sheet.eachRow((row, index) => {
    if (index === 1 || !row.hasValues) return;
    if (headers.every((_, column) => row.getCell(column + 1).value == null || row.getCell(column + 1).value === '')) return;
    records++;
    if (records > 500) return;
    try {
      const cell = (name: string) => row.getCell(headers.indexOf(name) + 1).value;
      const optional = (name: string) => headers.includes(name) ? text(cell(name)) : '';
      const origin = locationByName(cell('from_location'), 'from_location', references.locations);
      const destination = locationByName(cell('to_location'), 'to_location', references.locations);
      if (origin.type === destination.type) throw new Error('Choose an active city and airport using names from the Locations sheet');
      const from = origin.id, to = destination.id;
      const tripDate = date(cell('trip_date')), departure = date(cell('departure_time'), true);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tripDate) || Number.isNaN(Date.parse(tripDate)) || new Date(tripDate).toISOString().slice(0, 10) !== tripDate) throw new Error('trip_date must be YYYY-MM-DD');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(departure)) throw new Error('departure_time must be HH:mm in 24-hour format');
      const fare = text(cell('fare_cad'));
      if (!/^\d+(\.\d{1,2})?$/.test(fare) || Number(fare) > 99999999.99) throw new Error('fare_cad must be a nonnegative amount with up to two decimals');
      const status = optional('status') || 'draft';
      if (status !== 'draft' && status !== 'open') throw new Error('New trips must have status draft or open');
      const driver = optional('driver_id'), vehicle = optional('vehicle_id');
      if (driver && !references.drivers.some(item => item.id === driver && item.active)) throw new Error('driver_id must identify an active driver, or be blank');
      if (vehicle && !references.vehicles.some(item => item.id === vehicle && item.active)) throw new Error('vehicle_id must identify an active vehicle, or be blank');
      const key = [from, to, tripDate, departure].join('|');
      if (seen.has(key)) throw new Error('Duplicate route, date and departure time in this workbook');
      seen.add(key);
      trips.push({ from_location_id: from, to_location_id: to, trip_date: tripDate, departure_time: departure,
        fare_cents: Math.round(Number(fare) * 100), status, ...(driver ? { driver_id: driver } : {}), ...(vehicle ? { vehicle_id: vehicle } : {}) });
    } catch (error) { errors.push(`Row ${index}: ${error instanceof Error ? error.message : 'Invalid trip'}`); }
  });
  if (records > 500) errors.push('Import at most 500 trips at a time');
  if (!records) errors.push('Add at least one trip to the Trips sheet');
  return { trips, errors };
}

function styleSheet(book: Workbook, name: string, headers: string[], rows: (string | number)[][]) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(headers); rows.forEach(row => sheet.addRow(row));
  sheet.columns.forEach((column, index) => { column.width = Math.max(18, Math.min(44, headers[index].length + 5)); });
  sheet.getRow(1).height = 28;
  sheet.getRow(1).eachCell(cell => { cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF063970' } }; cell.alignment = { vertical: 'middle' }; });
  sheet.autoFilter = { from: 'A1', to: { row: Math.max(2, sheet.rowCount), column: headers.length } };
  return sheet;
}

export async function createTripTemplate(references?: ImportReferences) {
  const book = await workbook();
  book.creator = 'Hyperlane Solutions';
  styleSheet(book, 'Trips', tripColumns, []);
  const city = references?.locations.find(location => location.active && location.type === 'city')?.name || 'Kitimat';
  const airport = references?.locations.find(location => location.active && location.type === 'airport')?.name || 'Terrace Airport';
  styleSheet(book, 'Examples', tripColumns, [[city, airport, '2030-01-15', '07:30', 65, 'draft', '', ''], [airport, city, '2030-01-15', '12:00', 65, 'draft', '', '']]);
  const instructions = styleSheet(book, 'Instructions', ['Column', 'Required', 'Format / instructions'], [
    ['from_location', 'Yes', 'Departure location name; copy from the Locations reference sheet.'],
    ['to_location', 'Yes', 'Destination location name; one endpoint must be a city, the other an airport.'],
    ['trip_date', 'Yes', 'YYYY-MM-DD, e.g. 2030-01-15. Local service date.'],
    ['departure_time', 'Yes', 'HH:mm, 24-hour local time; e.g. 07:30 or 18:30.'],
    ['fare_cad', 'Yes', 'Fare per passenger in CAD; e.g. 65 or 65.50.'],
    ['status', 'No', 'draft or open. Blank defaults to draft.'],
    ['driver_id', 'No', 'Active driver ID, or leave blank.'],
    ['vehicle_id', 'No', 'Active vehicle ID, or leave blank.'],
    ['How to use', '', 'Fill only Trips; Examples are placeholders and are not imported.'],
    ['Location names', '', 'Use names from your directory. Capitalization and extra spaces are ignored; ambiguous names are rejected.'],
    ['Example names', '', 'Generic examples are placeholders; replace them with actual location names before copying into Trips.'],
    ['Reference sheets', '', 'Download the template in the app for current Locations, Drivers and Vehicles.'],
    ['Import rules', '', 'Maximum 500 rows / 2 MB .xlsx. No formulas. Duplicate departures are rejected.'],
    ['All or nothing', '', 'If any trip fails, the whole batch is rolled back. No partial import.'],
  ]);
  instructions.getColumn(3).width = 100; instructions.getColumn(3).alignment = { wrapText: true };
  if (references) {
    styleSheet(book, 'Locations', ['name', 'type', 'active'], references.locations.map(row => [row.name, row.type, row.active ? 'Yes' : 'No']));
    styleSheet(book, 'Drivers', ['id', 'name', 'active'], references.drivers.map(row => [row.id, row.fullName, row.active ? 'Yes' : 'No']));
    styleSheet(book, 'Vehicles', ['id', 'unit_number', 'passenger_capacity', 'active'], references.vehicles.map(row => [row.id, row.unit_number, row.passenger_capacity, row.active ? 'Yes' : 'No']));
  }
  return book.xlsx.writeBuffer();
}
