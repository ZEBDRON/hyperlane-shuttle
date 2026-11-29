import { createHash, timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import { errorFields, type FileLogger } from '../../shared/logging/file-logger';
import type { OutboxProcessor } from './outbox-processor';

const maxJobs = 25;
const batchWindowMs = 30_000;
const digest = (value: string) => createHash('sha256').update(value).digest();

export function registerOutboxCron(
  express: Express,
  token: string,
  outbox: Pick<OutboxProcessor, 'schedule' | 'processNext'>,
  logger: FileLogger,
) {
  const expected = digest(`Bearer ${token}`);
  let running = false;

  express.post('/api/v1/internal/outbox/run', async (req, res) => {
    const supplied = req.get('authorization');
    if (!supplied || !timingSafeEqual(digest(supplied), expected)) {
      res.sendStatus(401);
      return;
    }
    if (running) {
      res.status(409).json({ code: 'OUTBOX_RUN_IN_PROGRESS' });
      return;
    }

    running = true;
    const deadline = Date.now() + batchWindowMs;
    let processed = 0;
    try {
      await outbox.schedule();
      while (processed < maxJobs && Date.now() < deadline && !res.destroyed) {
        if (!await outbox.processNext()) break;
        processed++;
      }
      if (!res.destroyed) res.json({ processed });
    } catch (error) {
      logger.event('error', 'outbox_cron_failed', errorFields(error));
      if (!res.destroyed) res.status(503).json({ code: 'OUTBOX_RUN_FAILED' });
    } finally {
      running = false;
    }
  });
}
