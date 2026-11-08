import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { DataSource, EntitySchemaColumnOptions, QueryRunner } from 'typeorm';
import { configuration } from '../configuration/configuration';
import { bookingEntities, catalogEntities, legacyEntities } from './baseline-entities';

type Column = {
  COLUMN_NAME: string;
  COLUMN_TYPE: string;
  IS_NULLABLE: 'YES' | 'NO';
  COLUMN_KEY: string;
  EXTRA: string;
};

type Index = { Key_name: string; Column_name: string; Non_unique: number | string; Seq_in_index: number | string; Sub_part: number | null };

function columnType(column: EntitySchemaColumnOptions) {
  const suffix = column.unsigned ? ' unsigned' : '';
  switch (column.type) {
    case 'enum': return `enum(${(column.enum as string[]).map(value => `'${value}'`).join(',')})`;
    case 'decimal': return `decimal(${column.precision},${column.scale})${suffix}`;
    case 'char':
    case 'varchar': return `${column.type}(${column.length})`;
    case 'tinyint': return `tinyint(${column.width})${suffix}`;
    default: return `${column.type}${suffix}`;
  }
}

async function inspect(runner: QueryRunner) {
  const [server] = await runner.query('SELECT VERSION() AS version');
  const differences: string[] = [];
  const tables: Record<string, { rows: string; ddlSha256: string }> = {};

  const [projection] = await runner.query(`
    SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_routes'
      AND COLUMN_NAME IN ('airport_id','city_id','direction') LIMIT 1`);
  const [bookingProjection] = await runner.query(`SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='shuttle_bookings' AND COLUMN_NAME='hyper_core_revision')
      OR (TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='booking_id')) LIMIT 1`);
  const base = projection ? catalogEntities : legacyEntities;
  const [charterPrimary] = await runner.query(`SELECT 1 FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings'
      AND CONSTRAINT_NAME='PRIMARY' AND COLUMN_NAME='booking_id'`);
  const entities = bookingProjection ? bookingEntities(base, !!charterPrimary) : base;
  for (const { options: mapping } of entities) {
    const table = mapping.tableName;
    const columns: Column[] = await runner.query(
      'SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_KEY,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',
      [table],
    );
    if (columns.length === 0) {
      differences.push(`${table}: table missing or inaccessible`);
      continue;
    }
    const byName = new Map(columns.map(column => [column.COLUMN_NAME, column]));
    for (const [name, expected] of Object.entries(mapping.columns)) {
      const actual = byName.get(name);
      if (!actual) {
        differences.push(`${table}.${name}: column missing`);
        continue;
      }
      const columnTypeObserved = table === 'shuttle_messages' && name === 'channel' &&
        actual.COLUMN_TYPE === "enum('email','sms','both','whatsapp')"
        ? "enum('email','sms','both')" : actual.COLUMN_TYPE;
      const type = columnTypeObserved.replace(/^(int|bigint)\(\d+\)/, '$1');
      if (type !== columnType(expected) || (actual.IS_NULLABLE === 'YES') !== !!expected.nullable ||
          (actual.COLUMN_KEY === 'PRI') !== !!expected.primary ||
          actual.EXTRA.includes('auto_increment') !== (expected.generated === 'increment') ||
          actual.EXTRA.toUpperCase().includes('STORED GENERATED') !== (expected.generatedType === 'STORED')) {
        differences.push(`${table}.${name}: type, nullability or key differs from mapping`);
      }
    }
    for (const name of byName.keys()) {
      if (!Object.prototype.hasOwnProperty.call(mapping.columns, name)) differences.push(`${table}.${name}: unmapped column`);
    }

    const indexes: Index[] = await runner.query(`SHOW INDEX FROM \`${table}\``);
    const expectedIndexes = [...(mapping.indices ?? [])];
    if (table === 'shuttle_trips' && indexes.some(index => index.Key_name === 'idx_shuttle_trips_reminder_departure')) {
      expectedIndexes.push({ name: 'idx_shuttle_trips_reminder_departure', columns: ['trip_date','departure_time'] });
    }
    for (const index of expectedIndexes) {
      const parts = indexes.filter(part => part.Key_name === index.name)
        .sort((a, b) => Number(a.Seq_in_index) - Number(b.Seq_in_index));
      const expected = index.columns as string[];
      if (parts.length !== expected.length || !parts.every((part, i) =>
        part.Column_name === expected[i] && part.Sub_part === null && (Number(part.Non_unique) === 0) === !!index.unique,
      )) differences.push(`${table}.${index.name}: index differs from mapping`);
    }
    for (const name of new Set(indexes.map(index => index.Key_name))) {
      if (name !== 'PRIMARY' && !expectedIndexes.some(index => index.name === name)) {
        differences.push(`${table}.${name}: unmapped index`);
      }
    }

    const keys = await runner.query(
      `SELECT k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,
              k.REFERENCED_TABLE_SCHEMA=DATABASE() AS local_reference,r.DELETE_RULE,r.UPDATE_RULE
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME
         AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
       WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
      [table],
    );
    const expectedKeys = (mapping.foreignKeys ?? []).map(key => {
      if (table !== 'shuttle_bookings' || !['fk_shuttle_bookings_user','fk_shuttle_bookings_trip'].includes(key.name)) return key;
      const name = key.name.replace('fk_shuttle_bookings_', 'fk_shuttle_booking_history_');
      return keys.some(row => row.CONSTRAINT_NAME === name) ? { ...key, name, onDelete: 'RESTRICT' } : key;
    });
    for (const key of expectedKeys) {
      const matches = keys.filter(row => row.CONSTRAINT_NAME === key.name);
      const [row] = matches;
      if (matches.length !== 1 || !row.local_reference || row.COLUMN_NAME !== key.columnNames[0] ||
          row.REFERENCED_TABLE_NAME !== key.target || row.REFERENCED_COLUMN_NAME !== key.referencedColumnNames[0] ||
          row.DELETE_RULE !== key.onDelete || row.UPDATE_RULE !== key.onUpdate) {
        differences.push(`${table}.${key.name}: foreign key differs from mapping`);
      }
    }
    for (const name of new Set(keys.map(row => row.CONSTRAINT_NAME))) {
      if (!expectedKeys.some(key => key.name === name)) differences.push(`${table}.${name}: unmapped foreign key`);
    }

    const [definition] = await runner.query(`SHOW CREATE TABLE \`${table}\``);
    const ddl = definition['Create Table']?.replace(/ AUTO_INCREMENT=\d+\b/g, '');
    if (!ddl) {
      differences.push(`${table}: expected a base table`);
      continue;
    }
    if (!/\bENGINE=InnoDB\b/i.test(ddl)) differences.push(`${table}: expected InnoDB for consistent snapshots`);
    const [count] = await runner.query(`SELECT CAST(COUNT(*) AS CHAR) AS rows_count FROM \`${table}\``);
    tables[table] = { rows: count.rows_count, ddlSha256: createHash('sha256').update(ddl).digest('hex') };
  }

  let reconciliation = null;
  if (differences.length === 0) {
    const [bookings] = await runner.query(`
      SELECT CAST(COALESCE(SUM(passenger_total), 0) AS CHAR) AS bookedPassengers,
             CAST(COALESCE(SUM(subtotal_amount), 0) AS CHAR) AS subtotal,
             CAST(COALESCE(SUM(discount_amount), 0) AS CHAR) AS discount,
             CAST(COALESCE(SUM(custom_location_fee), 0) AS CHAR) AS customLocationFee,
             CAST(COALESCE(SUM(total_amount), 0) AS CHAR) AS total
      FROM shuttle_bookings`);
    const paymentsByStatus = await runner.query(`
      SELECT status, CAST(COUNT(*) AS CHAR) AS rows_count, CAST(SUM(amount) AS CHAR) AS amount
      FROM shuttle_payments GROUP BY status ORDER BY status`);
    reconciliation = { bookings, paymentsByStatus };
  }
  return { engineVersion: server.version, tables, reconciliation, differences };
}

async function baseline() {
  const { db } = configuration();
  const source = new DataSource({ type: 'mysql', connectorPackage: 'mysql2', ...db, entities: legacyEntities, synchronize: false, migrationsRun: false });
  await source.initialize();
  try {
    const runner = source.createQueryRunner();
    try {
      await runner.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await runner.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const report = await inspect(runner);
      console.log(JSON.stringify(report, null, 2));
      if (report.differences.length) process.exitCode = 1;
    } finally {
      try { await runner.query('ROLLBACK'); }
      finally { await runner.release(); }
    }
  } finally {
    await source.destroy();
  }
}

baseline().catch(() => {
  console.error('Baseline capture failed. Verify database connectivity and metadata/SELECT access.');
  process.exitCode = 1;
});
