import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { DataSource, MigrationExecutor } from 'typeorm';
import { configuration } from '../configuration/configuration';
import { Integrity1794000007000 } from './integrity.migration';
import { Messages1794000006000 } from './messages.migration';
import { Payments1794000005000 } from './payments.migration';
import { Bookings1794000003000, CharterPrimary1794000004000 } from './bookings.migration';
import { Auth1794000002000 } from './auth.migration';
import { Catalog1794000001000 } from './catalog.migration';
import { Infrastructure1794000000000 } from './infrastructure.migration';

async function migrate() {
  if (process.env.HYPER_CORE_CHARTER_PRIMARY_MIGRATION === 'true' && process.env.HYPER_CORE_BOOKINGS_MIGRATION !== 'true') {
    throw new Error('Phases 5–6: charter key switch requires HYPER_CORE_BOOKINGS_MIGRATION=true');
  }
  const { db: settings } = configuration('migration');
  const db = new DataSource({
    type: 'mysql',
    connectorPackage: 'mysql2',
    ...settings,
    synchronize: false,
    migrationsRun: false,
    // Phase 1 infrastructure still supports a blank development database.
    migrations: [
      Infrastructure1794000000000,
      ...(process.env.HYPER_CORE_CATALOG_MIGRATION === 'true' ? [Catalog1794000001000] : []),
      Auth1794000002000,
      ...(process.env.HYPER_CORE_BOOKINGS_MIGRATION === 'true' ? [Bookings1794000003000] : []),
      ...(process.env.HYPER_CORE_PAYMENTS_MIGRATION === 'true' ? [Payments1794000005000] : []),
      ...(process.env.HYPER_CORE_CHARTER_PRIMARY_MIGRATION === 'true' ? [CharterPrimary1794000004000] : []),
      ...(process.env.HYPER_CORE_MESSAGES_MIGRATION === 'true' ? [Messages1794000006000] : []),
      ...(process.env.HYPER_CORE_INTEGRITY_MIGRATION === 'true' ? [Integrity1794000007000] : []),
    ],
  });
  await db.initialize();
  try {
    const runner = db.createQueryRunner();
    try {
      const databaseHash = createHash('sha256').update(settings.database).digest('hex');
      const lock = `hyper-core-migrate:${databaseHash.slice(0, 44)}`;
      const [result] = await runner.query('SELECT GET_LOCK(?, 0) AS acquired', [lock]);
      if (Number(result.acquired) !== 1) throw new Error('Migration already running');
      try {
        const executor = new MigrationExecutor(db, runner);
        executor.transaction = 'none'; // MySQL DDL implicitly commits.
        await executor.executePendingMigrations();
      } finally {
        await runner.query('SELECT RELEASE_LOCK(?)', [lock]);
      }
    } finally {
      await runner.release();
    }
  } finally {
    await db.destroy();
  }
}

migrate().catch((error: unknown) => {
  if (error instanceof Error && (error.message.startsWith('Phase 3: ') || error.message.startsWith('Phase 9: ') || error.message.startsWith('Phases 5–6: '))) console.error(error.message);
  console.error('{"event":"migration_failed"}');
  process.exitCode = 1;
});
