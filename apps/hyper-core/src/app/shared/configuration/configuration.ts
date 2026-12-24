import { isAbsolute, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';

export class ConfigurationError extends Error {
  readonly name = 'ConfigurationError';
}

export function loadEnvironment() {
  const env = process.env;
  const appEnv = env.APP_ENV;
  if (!['development', 'staging', 'production'].includes(appEnv ?? '')) throw new ConfigurationError('APP_ENV must be injected explicitly');
  const appRoot = env.HYPER_CORE_APP_ROOT;
  if (appRoot === undefined && appEnv !== 'development') return env;
  if (!appRoot || !isAbsolute(appRoot)) throw new ConfigurationError('HYPER_CORE_APP_ROOT must be absolute');
  const path = resolve(appRoot, `.env.${appEnv}`);
  let values: Record<string, string>;
  try { values = parse(readFileSync(path)); } catch { throw new ConfigurationError('Selected environment file cannot be loaded'); }
  return { ...values, ...env, NODE_ENV: env.NODE_ENV };
}

export function configuration() {
  const env = loadEnvironment();
  const appEnv = env.APP_ENV;
  const required = (key: string) => {
    const value = env[key];
    if (!value?.trim()) throw new ConfigurationError(`Missing configuration: ${key}`);
    return value;
  };
  const integer = (key: string, fallback: number, min = 1, max = 2147483647) => {
    const value = env[key] ?? String(fallback);
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new ConfigurationError(`Invalid configuration: ${key}`);
    return Number(value);
  };
  const boolean = (key: string, fallback = false) => {
    const value = env[key] ?? String(fallback);
    if (!['true', 'false'].includes(value)) throw new ConfigurationError(`Invalid configuration: ${key}`);
    return value === 'true';
  };
  const url = (key: string) => {
    const value = required(key);
    if (!URL.canParse(value)) throw new ConfigurationError(`Invalid URL: ${key}`);
    const { protocol } = new URL(value);
    if (!['http:', 'https:'].includes(protocol) || (appEnv !== 'development' && protocol !== 'https:')) {
      throw new ConfigurationError(`Invalid URL: ${key}`);
    }
    return value;
  };
  if (env.NODE_ENV !== (appEnv === 'development' ? 'development' : 'production')) throw new ConfigurationError('NODE_ENV does not match APP_ENV');
  if ((env.SERVICE_TIMEZONE ?? 'America/Vancouver') !== 'America/Vancouver') throw new ConfigurationError('SERVICE_TIMEZONE must be America/Vancouver');
  const origins = required('CORS_ORIGINS').split(',').map(value => value.trim());
  for (const origin of origins) {
    if (!URL.canParse(origin)) throw new ConfigurationError('CORS_ORIGINS requires exact HTTP(S) origins');
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin ||
        (appEnv !== 'development' && parsed.protocol !== 'https:')) {
      throw new ConfigurationError('CORS_ORIGINS requires exact HTTP(S) origins');
    }
  }
  const secret = required('SESSION_SECRET');
  if (secret.length < 32) throw new ConfigurationError('SESSION_SECRET must contain at least 32 characters');
  const secure = boolean('SESSION_COOKIE_SECURE', appEnv !== 'development');
  if (appEnv !== 'development' && !secure) throw new ConfigurationError('Hosted cookies require HTTPS');
  const sameSite = env.SESSION_COOKIE_SAME_SITE ?? 'lax';
  if (!['strict', 'lax', 'none'].includes(sameSite) || (sameSite === 'none' && !secure)) throw new ConfigurationError('Invalid cookie SameSite policy');
  const sandbox = boolean('NOTIFICATION_SANDBOX_MODE', true);
  if (appEnv !== 'production' && !sandbox) throw new ConfigurationError('Sandbox notifications required outside production');
  const tls = boolean('DB_TLS_ENABLED');
  const reminderShort = integer('REMINDER_SHORT_INTERVAL_MINUTES', 120, 60, 120);
  if (![60, 120].includes(reminderShort)) throw new ConfigurationError('REMINDER_SHORT_INTERVAL_MINUTES must be 60 or 120');
  const whatsapp = boolean('WHATSAPP_ENABLED') ? {
    version: required('WHATSAPP_GRAPH_VERSION'), numberId: required('WHATSAPP_PHONE_NUMBER_ID'),
    token: required('WHATSAPP_ACCESS_TOKEN'), template: required('WHATSAPP_TEMPLATE_NAME'),
    language: env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US',
  } : null;
  if (whatsapp && (!/^v\d+\.\d+$/.test(whatsapp.version) || !/^\d+$/.test(whatsapp.numberId))) {
    throw new ConfigurationError('Invalid WhatsApp endpoint configuration');
  }
  if (env.SMTP_ENCRYPTION && !['none', 'starttls', 'tls'].includes(env.SMTP_ENCRYPTION)) throw new ConfigurationError('Invalid SMTP_ENCRYPTION');

  if (appEnv !== 'production' && env.STRIPE_SECRET_KEY?.startsWith('sk_live_')) throw new ConfigurationError('Live Stripe credentials prohibited outside production');
  const stripeEnabled = Boolean(env.STRIPE_SECRET_KEY?.trim());
  const emailConfigured = Boolean(env.SMTP_HOST?.trim() && env.MAIL_FROM_EMAIL?.trim());
  const smsConfigured = Boolean(env.TWILIO_ACCOUNT_SID?.trim() && env.TWILIO_AUTH_TOKEN?.trim() &&
    (env.TWILIO_MESSAGING_SERVICE_SID?.trim() || env.TWILIO_FROM_NUMBER?.trim()));
  const kioskEnabled = boolean('KIOSK_ENABLED');
  const kioskAccessKey = kioskEnabled ? required('KIOSK_ACCESS_KEY') : undefined;
  if (kioskAccessKey && kioskAccessKey.length < 32) throw new ConfigurationError('KIOSK_ACCESS_KEY must contain at least 32 characters');
  const kioskCookieName = env.KIOSK_SESSION_COOKIE_NAME ?? 'hyper_core_kiosk';
  if (kioskCookieName === (env.SESSION_COOKIE_NAME ?? 'hyper_core_session')) throw new ConfigurationError('Session cookie names must be distinct');
  const currency = (env.STRIPE_CURRENCY || 'cad').toLowerCase();
  if (stripeEnabled && (currency !== 'cad' || !/^(sk|rk)_(test|live)_/.test(required('STRIPE_SECRET_KEY')) ||
      (env.STRIPE_WEBHOOK_SECRET && !env.STRIPE_WEBHOOK_SECRET.startsWith('whsec_')) ||
      (appEnv !== 'production' && /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY)))) {
    throw new ConfigurationError('Invalid Stripe Checkout configuration');
  }
  const googleApp = new URL(url('ADMIN_APP_URL'));
  if ((!origins.includes(googleApp.origin) || googleApp.pathname !== '/' || googleApp.search || googleApp.hash || googleApp.username || googleApp.password)) {
    throw new ConfigurationError('ADMIN_APP_URL must be an allowed CORS origin without a path');
  }
  const adminGoogle = {
    clientId: required('GOOGLE_CLIENT_ID'), clientSecret: required('GOOGLE_CLIENT_SECRET'),
    redirectUri: new URL('/auth/callback', googleApp).toString(),
  };
  if (!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(adminGoogle.clientId)) throw new ConfigurationError('Invalid GOOGLE_CLIENT_ID');
  const outboxCronToken = env.OUTBOX_CRON_TOKEN || undefined;
  if (outboxCronToken && !/^[a-zA-Z0-9_-]{32,128}$/.test(outboxCronToken)) {
    throw new ConfigurationError('OUTBOX_CRON_TOKEN must be a 32–128 character URL-safe token');
  }
  const voiceNumber = env.TWILIO_DRIVER_VOICE_NUMBER?.trim();
  const driverVoice = voiceNumber ? {
    sender: voiceNumber, sid: required('TWILIO_ACCOUNT_SID').trim(), token: required('TWILIO_AUTH_TOKEN').trim(),
  } : null;
  if (driverVoice && (!/^\+[1-9]\d{7,14}$/.test(driverVoice.sender) || !/^AC[a-f0-9]{32}$/i.test(driverVoice.sid))) {
    throw new ConfigurationError('Invalid driver Voice configuration');
  }
  return {
    adminGoogle,
    driverVoice,
    outboxCronToken,
    stripe: { enabled: stripeEnabled, key: env.STRIPE_SECRET_KEY, webhook: env.STRIPE_WEBHOOK_SECRET,
      currency, description: env.STRIPE_PAYMENT_DESCRIPTION || 'Hyperlane shuttle booking',
      returnUrl: stripeEnabled ? url('BOOKING_APP_URL') : undefined,
      kioskReturnUrl: stripeEnabled && kioskEnabled ? url('KIOSK_APP_URL') : undefined },
    kiosk: { enabled: kioskEnabled, accessKey: kioskAccessKey, cookieName: kioskCookieName, idleMs: integer('KIOSK_IDLE_SECONDS', 300, 60, 900) * 1000 },
    sessionPoolMax: integer('SESSION_DB_POOL_MAX', 2, 1, 10),
    trustProxyHops: integer('TRUST_PROXY_HOPS', 0, 0, 5),
    appEnv, port: integer('PORT', 3000, 1, 65535), release: env.RELEASE_ID ?? 'unknown', origins,
    publicApiUrl: url('PUBLIC_API_URL'), docs: boolean('DOCS_ENABLED'), docsToken: env.DOCS_ACCESS_TOKEN,
    session: { secret, secure, sameSite: sameSite as 'lax' | 'strict' | 'none', name: env.SESSION_COOKIE_NAME ?? 'hyper_core_session', ttl: integer('SESSION_TTL_SECONDS', 28800) },
    db: { host: required('DB_HOST'), port: integer('DB_PORT', 3306, 1, 65535), database: required('DB_NAME'), username: required('DB_USER'), password: required('DB_PASSWORD'), poolSize: integer('DB_POOL_MAX', 10, 1, 50), extra: { queueLimit: integer('DB_POOL_QUEUE_LIMIT', 50, 1, 500) }, connectTimeout: integer('DB_CONNECT_TIMEOUT_MS', 10000), ssl: tls ? { rejectUnauthorized: true, ...(env.DB_TLS_CA_PATH ? { ca: readFileSync(env.DB_TLS_CA_PATH, 'utf8') } : {}) } : undefined },
    worker: { pollMs: integer('WORKER_POLL_MS', 2000, 100), leaseSeconds: integer('WORKER_LEASE_SECONDS', 60, 10), maxAttempts: integer('WORKER_MAX_ATTEMPTS', 8, 1, 30) },
    otp: {
      ttl: integer('OTP_TTL_SECONDS', 300, 60, 900),
      attempts: integer('OTP_MAX_ATTEMPTS', 5, 1, 10),
      smtp: {
        host: env.SMTP_HOST, port: integer('SMTP_PORT', 587, 1, 65535),
        username: env.SMTP_USERNAME, password: env.SMTP_PASSWORD,
        encryption: env.SMTP_ENCRYPTION ?? 'starttls', timeoutMs: integer('SMTP_TIMEOUT_SECONDS', 20, 1, 60) * 1000,
        from: env.MAIL_FROM_EMAIL, fromName: env.MAIL_FROM_NAME,
      },
      twilio: {
        sid: env.TWILIO_ACCOUNT_SID, token: env.TWILIO_AUTH_TOKEN,
        sender: env.TWILIO_FROM_NUMBER, service: env.TWILIO_MESSAGING_SERVICE_SID,
      },
    },
    reminders: { enabled: emailConfigured || smsConfigured, short: reminderShort },
    notifications: { enabled: emailConfigured || smsConfigured, emailEnabled: emailConfigured, smsEnabled: smsConfigured, whatsapp, sandbox, emails: (env.NOTIFICATION_ALLOWED_EMAILS ?? '').split(',').filter(Boolean), phones: (env.NOTIFICATION_ALLOWED_PHONES ?? '').split(',').filter(Boolean) },
  };
}
export type Configuration = ReturnType<typeof configuration>;
