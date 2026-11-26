import { writeTransaction } from './app/shared/database/transaction-retry';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AppModule } from './app/app.module';
import { Configuration } from './app/shared/configuration/configuration';
import { BackgroundWork } from './app/modules/notifications/background-work';
import { PaymentsService } from './app/modules/payments/payments.service';
import { NotificationProvider } from './app/modules/notifications/delivery';
import { errorFields, FileLogger } from './app/shared/logging/file-logger';

const logger = FileLogger.fromEnvironment('worker');

async function worker() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger, abortOnError: false });
  const config = app.get(ConfigService).getOrThrow<Configuration['worker']>('worker');
  logger.event('info', 'worker_started');
  const db = app.get(DataSource), provider = app.get(NotificationProvider), owner = randomUUID();
  const settings = app.get(ConfigService);
  const reminders = settings.getOrThrow<Configuration['reminders']>('reminders');
  const paymentEnabled = settings.get<boolean>('stripe.enabled') === true;
  const notificationsEnabled = settings.get<boolean>('notifications.enabled') === true;
  const channels: ('email' | 'sms')[] = [];
  if (settings.get<boolean>('notifications.emailEnabled')) channels.push('email');
  if (settings.get<boolean>('notifications.smsEnabled')) channels.push('sms');
  const work = new BackgroundWork(db, provider, app.get(PaymentsService), reminders, paymentEnabled, channels);
  let nextSchedule = 0;
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stopping = true; });
  try {
    while (!stopping) {
      if (Date.now() >= nextSchedule) {
        nextSchedule = Date.now() + 30000;
        try { await work.schedule(); }
        catch (error) { logger.event('error', 'outbox_schedule_failed', errorFields(error)); }
      }
      const row = await writeTransaction(db, async tx => {
        await tx.query(
          `UPDATE hyper_core_outbox SET failed_at=UTC_TIMESTAMP(3),lease_owner=NULL,lease_until=NULL
           WHERE completed_at IS NULL AND failed_at IS NULL AND attempts>=?
             AND (lease_until IS NULL OR lease_until<UTC_TIMESTAMP(3))`,
          [config.maxAttempts],
        );
        const [job] = await tx.query(`SELECT id,topic,payload,dedupe_key,attempts FROM hyper_core_outbox
          WHERE completed_at IS NULL AND failed_at IS NULL AND available_at<=UTC_TIMESTAMP(3)
            AND (lease_until IS NULL OR lease_until<UTC_TIMESTAMP(3))
            AND (? OR topic NOT IN ('notification','booking-notice')) AND (? OR topic<>'reminder')
            AND (? OR topic<>'payment-reconcile') ORDER BY id LIMIT 1 FOR UPDATE`,
        [notificationsEnabled,reminders.enabled,paymentEnabled]);
        if (!job) return undefined;
        await tx.query('UPDATE hyper_core_outbox SET lease_owner=?,lease_until=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),attempts=attempts+1 WHERE id=?', [owner, config.leaseSeconds, job.id]);
        return job;
      });
      if (!row) { await setTimeout(config.pollMs); continue; }
      const heartbeat = setInterval(() => {
        void db.query('UPDATE hyper_core_outbox SET lease_until=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)) WHERE id=? AND lease_owner=?', [config.leaseSeconds, row.id, owner]).catch(error => {
          logger.event('error', 'outbox_heartbeat_failed', { outboxId: String(row.id), ...errorFields(error) });
          stopping = true;
        });
      }, Math.floor(config.leaseSeconds * 1000 / 3));
      try {
        await work.run(row.topic, typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload, row.dedupe_key);
        await db.query('UPDATE hyper_core_outbox SET completed_at=UTC_TIMESTAMP(3),lease_until=NULL WHERE id=? AND lease_owner=?', [row.id, owner]);
      } catch (error) {
        await db.query('UPDATE hyper_core_outbox SET failed_at=IF(attempts>=?,UTC_TIMESTAMP(3),NULL),available_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),lease_until=NULL,lease_owner=NULL WHERE id=? AND lease_owner=?', [config.maxAttempts, Math.min(3600, 2 ** Math.min(row.attempts + 1, 12)), row.id, owner]);
        logger.event('error', 'outbox_attempt_failed', { outboxId: String(row.id), ...errorFields(error) });
      } finally { clearInterval(heartbeat); }
    }
  } finally {
    await app.close();
    logger.event('info', 'worker_stopped');
  }
}
worker().catch(error => {
  logger.event('fatal', 'worker_failed', errorFields(error));
  process.exitCode = 1;
});
