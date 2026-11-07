import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { DataSource, MigrationExecutor } from 'typeorm';
import { configuration } from '../configuration/configuration';
import { Catalog1794000001000 } from './catalog.migration';
import { Infrastructure1794000000000 } from './infrastructure.migration';

async function migrate() {
  const { db: settings } = configuration('migration');
  const db = new DataSource({
    type: 'mysql',
    connectorPackage: 'mysql2',
    ...settings,
    synchronize: false,
    migrationsRun: false,
    // Phase 1 infrastructure still supports a blank development database.
    migrations: process.env.HYPER_CORE_CATALOG_MIGRATION === 'true'
      ? [Infrastructure1794000000000, Catalog1794000001000]
      : [Infrastructure1794000000000],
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
  if (error instanceof Error && error.message.startsWith('Phase 3: ')) console.error(error.message);
  console.error('{"event":"migration_failed"}');
  process.exitCode = 1;
});
