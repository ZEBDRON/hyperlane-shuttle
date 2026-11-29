import { LoggerService } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { ConfigurationError, loadEnvironment } from '../configuration/configuration';

const priorities = { verbose: 0, debug: 1, info: 2, warn: 3, error: 4, fatal: 5 } as const;
type Level = keyof typeof priorities;
type Fields = Record<string, string | number | undefined>;

const requestContext = new AsyncLocalStorage<string>();
const knownContexts = new Set(['NestFactory', 'InstanceLoader', 'RoutesResolver', 'RouterExplorer',
  'NestApplication', 'ExceptionHandler', 'ExceptionsHandler', 'TypeOrmModule', 'AuthService']);

// Framework startup messages are safe to retain when they match Nest's own static formats.
const lifecycleMessages = [
  /^Starting Nest application\.\.\.$/,
  /^Nest application successfully started$/,
  /^[A-Za-z0-9_]+ dependencies initialized$/,
  /^[A-Za-z0-9_]+Controller \{\/[A-Za-z0-9_/:.{}*-]*\}:$/,
  /^Mapped \{\/[A-Za-z0-9_/:.{}*-]*, [A-Z]+\} route$/,
  /^otp_delivery_failed$/,
  /^otp_account_not_eligible$/,
];

export function requestRoute(route: unknown) {
  return typeof route === 'string' && /^\/[A-Za-z0-9_/:.{}*-]{0,200}$/.test(route) ? route : undefined;
}

export function errorFields(error: unknown): Fields {
  if (!(error instanceof Error)) return { errorType: 'UnknownError' };
  const { name, code } = error as Error & { code?: unknown };
  // Raw exception messages and stacks can contain SQL, request data or credentials.
  return {
    errorType: /^[A-Za-z][A-Za-z0-9]{0,60}(Error|Exception)$/.test(name) || name === 'Error' ? name : 'Error',
    errorCode: typeof code === 'string' && /^(ER_[A-Z_]+|E[A-Z][A-Z_]{2,24}|PROTOCOL_[A-Z_]+)$/.test(code) ? code : undefined,
  };
}

const startupDiagnostics: Record<string, string> = {
  ER_ACCESS_DENIED_ERROR: 'MariaDB rejected the login. Check DB_HOST, DB_USER, and DB_PASSWORD, and confirm the user can connect from the app host.',
  ER_DBACCESS_DENIED_ERROR: 'The database user cannot access DB_NAME. Check its permissions for the configured database.',
  ER_BAD_DB_ERROR: 'The configured database does not exist. Check DB_NAME and create the database before starting Hyper Core.',
  ER_NO_SUCH_TABLE: 'A required database table is missing. Check that DB_NAME points to the Hyper Core database and that its schema is up to date.',
  ER_TABLEACCESS_DENIED_ERROR: 'MariaDB denied a table operation. Check the database user permissions for Hyper Core.',
  ER_UNKNOWN_COLLATION: 'The database server does not support the collation required by the schema. Check the MariaDB version.',
  ECONNREFUSED: 'The connection was refused. Confirm MariaDB is running and check DB_HOST and DB_PORT.',
  ENOTFOUND: 'The database hostname could not be resolved. Check DB_HOST.',
  EAI_AGAIN: 'The database hostname lookup failed temporarily. Check DB_HOST and DNS on the app host.',
  ETIMEDOUT: 'The connection timed out. Check that the app can reach the database at DB_HOST and DB_PORT.',
  EADDRINUSE: 'The HTTP port is already in use. Check PORT and whether another process is listening on it.',
};

export function startupErrorFields(error: unknown): Fields {
  const fields = errorFields(error);
  if (error instanceof ConfigurationError) {
    return { ...fields, message: error.message };
  }
  return {
    ...fields,
    message: startupDiagnostics[fields.errorCode] ?? 'Hyper Core could not start. Check the configured environment and preceding runtime logs.',
  };
}

export class FileLogger implements LoggerService {
  readonly filePath: string;
  private reportedFileFailure = false;

  constructor(
    private readonly service: 'api' | 'worker',
    path: string,
    private readonly minimum: Level,
  ) {
    this.filePath = resolve(path);
    try {
      mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    } catch {
      this.reportFileFailure();
    }
  }

  static fromEnvironment(service: 'api' | 'worker') {
    let env = process.env;
    try {
      env = loadEnvironment();
    } catch {
      // Keep the fallback available to record a subsequent bootstrap failure.
    }
    const minimum = env.LOG_LEVEL?.toLowerCase() as Level | undefined;
    const hosted = env.HYPER_CORE_APP_ROOT === undefined && (env.APP_ENV === 'staging' || env.APP_ENV === 'production');
    const logFile = env.LOG_FILE?.trim() || (hosted
      ? resolve(homedir(), 'hypercore-logs', `${env.APP_ENV}.log`)
      : 'logs/hyper-core.log');
    return new FileLogger(service, logFile,
      minimum && Object.prototype.hasOwnProperty.call(priorities, minimum) ? minimum : 'info');
  }

  withRequest<T>(requestId: string, run: () => T): T {
    return requestContext.run(requestId, run);
  }

  event(level: Level, event: string, fields: Fields = {}) {
    if (priorities[level] < priorities[this.minimum]) return;
    const line = JSON.stringify({
      timestamp: new Date().toISOString(), level, event, service: this.service,
      pid: process.pid, requestId: requestContext.getStore(), ...fields,
    });
    try {
      // One short append per entry keeps it intact across API/worker processes and process shutdown.
      appendFileSync(this.filePath, line + '\n', { mode: 0o600 });
    } catch {
      this.reportFileFailure();
    }
    (priorities[level] >= priorities.warn ? process.stderr : process.stdout).write(line + '\n');
  }

  log(message: unknown, ...params: unknown[]) { this.framework('info', message, params); }
  error(message: unknown, ...params: unknown[]) { this.framework('error', message, params); }
  warn(message: unknown, ...params: unknown[]) { this.framework('warn', message, params); }
  debug(message: unknown, ...params: unknown[]) { this.framework('debug', message, params); }
  verbose(message: unknown, ...params: unknown[]) { this.framework('verbose', message, params); }
  fatal(message: unknown, ...params: unknown[]) { this.framework('fatal', message, params); }

  private framework(level: Level, message: unknown, params: unknown[]) {
    const context = params[params.length - 1];
    this.event(level, 'nest', {
      context: typeof context === 'string' && knownContexts.has(context) ? context : undefined,
      message: typeof message === 'string' && lifecycleMessages.some(pattern => pattern.test(message)) ? message : undefined,
      ...(message instanceof Error ? errorFields(message) : {}),
    });
  }

  private reportFileFailure() {
    if (this.reportedFileFailure) return;
    this.reportedFileFailure = true;
    process.stderr.write(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: this.service, event: 'log_file_unavailable' }) + '\n');
  }
}
