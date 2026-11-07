import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { DataSource, MigrationExecutor } from 'typeorm';
import { configuration } from '../configuration/configuration';
import { Infrastructure1794000000000 } from './infrastructure.migration';

async function migrate() {
  const { db: settings } = configuration('migration');
  const db = new DataSource({
    type: 'mysql',
    ...settings,
    synchronize: false,
    migrationsRun: false,
    migrations: [Infrastructure1794000000000],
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

migrate().catch(() => {
  console.error('{"event":"migration_failed"}');
  process.exitCode = 1;
});
