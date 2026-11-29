import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { writeTransaction } from '../../shared/database/transaction-retry';
import type { Configuration } from '../../shared/configuration/configuration';
import { errorFields, type FileLogger } from '../../shared/logging/file-logger';
import { PaymentsService } from '../payments/payments.service';
import { BackgroundWork } from './background-work';
import { NotificationProvider } from './delivery';

export class OutboxProcessor {
  private readonly owner = randomUUID();
  private readonly db: DataSource;
  private readonly config: Configuration['worker'];
  private readonly remindersEnabled: boolean;
  private readonly notificationsEnabled: boolean;
  private readonly paymentEnabled: boolean;
  private readonly work: BackgroundWork;

  constructor(app: INestApplicationContext, private readonly logger: FileLogger) {
    const settings = app.get(ConfigService);
    this.db = app.get(DataSource);
    this.config = settings.getOrThrow<Configuration['worker']>('worker');
    const reminders = settings.getOrThrow<Configuration['reminders']>('reminders');
    this.remindersEnabled = reminders.enabled;
    this.notificationsEnabled = settings.get<boolean>('notifications.enabled') === true;
    this.paymentEnabled = settings.get<boolean>('stripe.enabled') === true;
    const channels: ('email' | 'sms')[] = [];
    if (settings.get<boolean>('notifications.emailEnabled')) channels.push('email');
    if (settings.get<boolean>('notifications.smsEnabled')) channels.push('sms');
    this.work = new BackgroundWork(this.db, app.get(NotificationProvider), app.get(PaymentsService), reminders, this.paymentEnabled, channels);
  }

  schedule() {
    return this.work.schedule();
  }

  async processNext(): Promise<boolean> {
    const row = await writeTransaction(this.db, async tx => {
      await tx.query(
        `UPDATE hyper_core_outbox SET failed_at=UTC_TIMESTAMP(3),lease_owner=NULL,lease_until=NULL
         WHERE completed_at IS NULL AND failed_at IS NULL AND attempts>=?
           AND (lease_until IS NULL OR lease_until<UTC_TIMESTAMP(3))`,
        [this.config.maxAttempts],
      );
      const [job] = await tx.query(`SELECT id,topic,payload,dedupe_key,attempts FROM hyper_core_outbox
        WHERE completed_at IS NULL AND failed_at IS NULL AND available_at<=UTC_TIMESTAMP(3)
          AND (lease_until IS NULL OR lease_until<UTC_TIMESTAMP(3))
          AND (? OR topic NOT IN ('notification','booking-notice')) AND (? OR topic<>'reminder')
          AND (? OR topic<>'payment-reconcile') ORDER BY id LIMIT 1 FOR UPDATE`,
      [this.notificationsEnabled, this.remindersEnabled, this.paymentEnabled]);
      if (!job) return undefined;
      await tx.query('UPDATE hyper_core_outbox SET lease_owner=?,lease_until=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),attempts=attempts+1 WHERE id=?', [this.owner, this.config.leaseSeconds, job.id]);
      return job;
    });
    if (!row) return false;
    let heartbeatFailed = false;
    const heartbeat = setInterval(() => {
      void this.db.query('UPDATE hyper_core_outbox SET lease_until=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)) WHERE id=? AND lease_owner=?', [this.config.leaseSeconds, row.id, this.owner]).catch(error => {
        this.logger.event('error', 'outbox_heartbeat_failed', { outboxId: String(row.id), ...errorFields(error) });
        heartbeatFailed = true;
      });
    }, Math.floor(this.config.leaseSeconds * 1000 / 3));
    try {
      await this.work.run(row.topic, typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload, row.dedupe_key);
      await this.db.query('UPDATE hyper_core_outbox SET completed_at=UTC_TIMESTAMP(3),lease_until=NULL WHERE id=? AND lease_owner=?', [row.id, this.owner]);
    } catch (error) {
      await this.db.query('UPDATE hyper_core_outbox SET failed_at=IF(attempts>=?,UTC_TIMESTAMP(3),NULL),available_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),lease_until=NULL,lease_owner=NULL WHERE id=? AND lease_owner=?', [this.config.maxAttempts, Math.min(3600, 2 ** Math.min(row.attempts + 1, 12)), row.id, this.owner]);
      this.logger.event('error', 'outbox_attempt_failed', { outboxId: String(row.id), ...errorFields(error) });
    } finally { clearInterval(heartbeat); }
    if (heartbeatFailed) throw new Error('Could not renew the outbox lease');
    return true;
  }
}
