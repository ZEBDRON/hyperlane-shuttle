import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import session from 'express-session';
import mysqlSession from 'express-mysql-session';
import helmet from 'helmet';
import { createPool } from 'mysql2/promise';
import { AppModule } from './app/app.module';
import { registerOutboxCron } from './app/modules/notifications/outbox-cron';
import { OutboxProcessor } from './app/modules/notifications/outbox-processor';
import { ConfigurationError, type Configuration } from './app/shared/configuration/configuration';
import { errorFields, FileLogger, requestRoute, startupErrorFields } from './app/shared/logging/file-logger';
import { JsonErrors } from './app/shared/http/errors';

const logger = FileLogger.fromEnvironment('api');

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger, abortOnError: false });
  app.useBodyParser('json', { limit: '256kb' });
  const config = app.get(ConfigService);
  const settings = { appEnv: config.get('appEnv'), release: config.get('release') };
  const cookie = config.getOrThrow<Configuration['session']>('session');
  const db = config.getOrThrow<Configuration['db']>('db');
  const origins = config.getOrThrow<string[]>('origins');
  const proxyHops = config.getOrThrow<number>('trustProxyHops');
  if (proxyHops) app.getHttpAdapter().getInstance().set('trust proxy', proxyHops);
  app.enableShutdownHooks();
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new JsonErrors(logger));
  app.use(helmet());
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-ID', req.requestId);
    res.setHeader('Cache-Control', 'private, no-store');
    const start = Date.now();
    const record = (event: 'http' | 'http_aborted', status?: number) => {
      const level = status >= 500 ? 'error' : event === 'http_aborted' || status >= 400 ? 'warn' : 'info';
      logger.event(level, event, {
        requestId: req.requestId, method: req.method, route: requestRoute(req.route?.path),
        status, durationMs: Date.now() - start,
      });
    };
    res.once('finish', () => record('http', res.statusCode));
    res.once('close', () => { if (!res.writableFinished) record('http_aborted'); });
    logger.withRequest(req.requestId, next);
  });
  app.enableCors({ origin: origins, credentials: true, allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key'], exposedHeaders: ['X-Request-ID'] });
  const kiosk = config.getOrThrow<Configuration['kiosk']>('kiosk');
  const Store = mysqlSession(session);
  const sessionPool = createPool({
    host: db.host, port: db.port, user: db.username, password: db.password,
    database: db.database, ssl: db.ssl, connectTimeout: db.connectTimeout, connectionLimit: config.getOrThrow<number>('sessionPoolMax'), queueLimit: db.extra.queueLimit,
  });
  const storeOptions = {
    createDatabaseTable: false,
    endConnectionOnClose: false,
    expiration: cookie.ttl * 1000,
    schema: { tableName: 'hyper_core_sessions' },
  };
  // The store supports promise pools at runtime, but its types declare callback pools only.
  const storePool = sessionPool as unknown as NonNullable<ConstructorParameters<typeof Store>[1]>;
  const store = new Store(storeOptions, storePool);
  // express-session installs a cookie-specific generator on each store instance.
  // Separate stores prevent the kiosk cookie path/lifetime from overriding account sessions.
  const kioskStore = new Store({ ...storeOptions, expiration: kiosk.idleMs }, storePool);
  async function closeSessions() {
    await Promise.all([store.close(), kioskStore.close()]);
    await sessionPool.end();
  }
  let sessionsClosed: Promise<void> | undefined;
  const closeSessionsOnce = () => sessionsClosed ??= closeSessions();
  app.getHttpServer().once('close', () => {
    void closeSessionsOnce().catch(error => logger.event('error', 'session_store_close_failed', errorFields(error)));
  });
  try {
    const express = app.getHttpAdapter().getInstance();
    const outboxCronToken = config.get<string>('outboxCronToken');
    // The cron caller uses a bearer token and has no browser session.
    if (outboxCronToken) registerOutboxCron(express, outboxCronToken, new OutboxProcessor(app, logger), logger);
    store.on('error', error => logger.event('error', 'session_store_error', errorFields(error)));
    kioskStore.on('error', error => logger.event('error', 'kiosk_session_store_error', errorFields(error)));
    const options = { secret: cookie.secret, store, resave: false, saveUninitialized: false,
      cookie: { path: '/', httpOnly: true, secure: cookie.secure, sameSite: cookie.sameSite, maxAge: cookie.ttl * 1000 } };
    const accountSession = session({ ...options, name: cookie.name });
    const kioskSession = session({ ...options, store: kioskStore, name: kiosk.cookieName,
      cookie: { ...options.cookie, path: '/api/v1/kiosk', sameSite: 'lax', maxAge: kiosk.idleMs } });
    app.use((req, res, next) => {
      const useKiosk = req.path === '/api/v1/kiosk' || req.path.startsWith('/api/v1/kiosk/');
      return (useKiosk ? kioskSession : accountSession)(req, res, next);
    });
    app.use((req, res, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
      // This exact endpoint authenticates the original request bytes with Stripe's signature.
      if (req.method === 'POST' && req.path === '/api/v1/payments/stripe/webhook') return next();
      const supplied = req.headers['x-csrf-token'];
      const expected = req.session.csrfToken;
      if (!origins.includes(req.headers.origin) || typeof supplied !== 'string' || !expected || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return res.status(403).json({ statusCode: 403, code: 'CSRF_INVALID', message: 'Invalid CSRF token or origin', requestId: req.requestId });
      next();
    });
    express.get('/api/v1/auth/csrf', (req, res) => { req.session.csrfToken ??= randomBytes(32).toString('hex'); res.json({ csrfToken: req.session.csrfToken }); });
    if (config.get('docs')) {
      const token = config.get<string>('docsToken');
      if (!token || token.length < 32) throw new ConfigurationError('DOCS_ACCESS_TOKEN requires at least 32 characters');
      express.use(['/api/v1/docs', '/api/v1/docs-json', '/api/v1/docs-yaml'], (req, res, next) => { if (req.headers.authorization !== `Bearer ${token}`) return res.sendStatus(401); next(); });
      SwaggerModule.setup('api/v1/docs', app, SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('HyperCore').setVersion('1').build()));
    }
    await app.listen(config.getOrThrow<number>('port'));
    logger.event('info', 'started', settings);
    if (process.env.NX_READY_SIGNAL_SOCKET) {
      const load = new Function('s', 'return import(s)') as (s: string) => Promise<{ emitReadySignal(server: unknown): boolean }>;
      (await load('@nx/js/ready-signal')).emitReadySignal(app.getHttpServer());
    }
  } catch (error) {
    await Promise.allSettled([app.close(), closeSessionsOnce()]);
    throw error;
  }
}
bootstrap().catch(error => {
  logger.event('fatal', 'startup_failed', startupErrorFields(error));
  process.exitCode = 1;
});
