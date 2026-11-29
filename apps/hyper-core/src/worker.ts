import { setTimeout } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app/app.module';
import type { Configuration } from './app/shared/configuration/configuration';
import { OutboxProcessor } from './app/modules/notifications/outbox-processor';
import { errorFields, FileLogger, startupErrorFields } from './app/shared/logging/file-logger';

const logger = FileLogger.fromEnvironment('worker');

async function worker() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger, abortOnError: false });
  try {
    const config = app.get(ConfigService).getOrThrow<Configuration['worker']>('worker');
    const outbox = new OutboxProcessor(app, logger);
    let nextSchedule = 0;
    let stopping = false;
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stopping = true; });
    logger.event('info', 'worker_started');
    while (!stopping) {
      if (Date.now() >= nextSchedule) {
        nextSchedule = Date.now() + 30000;
        try { await outbox.schedule(); }
        catch (error) { logger.event('error', 'outbox_schedule_failed', errorFields(error)); }
      }
      if (!stopping && !await outbox.processNext()) await setTimeout(config.pollMs);
    }
  } finally {
    await app.close();
    logger.event('info', 'worker_stopped');
  }
}
worker().catch(error => {
  logger.event('fatal', 'worker_failed', startupErrorFields(error));
  process.exitCode = 1;
});
