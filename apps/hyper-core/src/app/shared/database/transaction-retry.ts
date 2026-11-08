import { randomInt } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { DataSource, EntityManager } from 'typeorm';

/** Retry only database work whose transaction MySQL explicitly rolled back. */
export async function writeTransaction<T>(db: DataSource, work: (tx: EntityManager) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction('READ COMMITTED', work);
    } catch (error) {
      const failure = error as { code?: string; errno?: number; driverError?: { code?: string; errno?: number } };
      const cause = failure?.driverError ?? failure;
      if (attempt >= 3 || (cause?.code !== 'ER_LOCK_DEADLOCK' && cause?.errno !== 1213)) throw error;
      await setTimeout(attempt * randomInt(15, 55));
    }
  }
}
