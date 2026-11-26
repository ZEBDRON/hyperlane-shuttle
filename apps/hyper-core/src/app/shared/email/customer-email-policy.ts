import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Resolver } from 'node:dns/promises';
import { domainToASCII } from 'node:url';
import { isEmail } from 'class-validator';

// Bundled CC0 data; see README.md and DISPOSABLE-DOMAINS-LICENSE.txt.
const disposableDomains = new Set<string>(require('./disposable-email-domains.json'));
const reservedDomains = new Set(['example.com', 'example.net', 'example.org', 'example', 'test', 'invalid', 'localhost', 'local', 'internal', 'onion', 'arpa']);
type MailExchanger = { exchange: string; priority: number };
type Lookup = (domain: string) => Promise<MailExchanger[]>;

async function lookupMx(domain: string) {
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  // Bound total latency even when the host has several configured DNS servers.
  const deadline = setTimeout(() => resolver.cancel(), 3000);
  try { return await resolver.resolveMx(domain); }
  finally { clearTimeout(deadline); resolver.cancel(); }
}

function rejected(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}
function unavailable(): never {
  throw new ServiceUnavailableException({ code: 'EMAIL_VALIDATION_UNAVAILABLE', message: 'Email validation is temporarily unavailable. Please try again shortly.' });
}

export class CustomerEmailPolicy {
  private readonly cache = new Map<string, { valid: boolean; expires: number }>();
  private readonly pending = new Map<string, Promise<boolean>>();

  constructor(private readonly environment: unknown, private readonly lookup: Lookup = lookupMx) {}

  async validate(value: string): Promise<string> {
    const trimmed = value.trim().toLowerCase();
    if (!['staging', 'production'].includes(String(this.environment))) return trimmed;
    const at = trimmed.lastIndexOf('@');
    const domain = domainToASCII(trimmed.slice(at + 1));
    const email = trimmed.slice(0, at) + '@' + domain;
    if (at < 1 || !isEmail(email, { allow_ip_domain: false, allow_utf8_local_part: false, require_tld: true })) {
      rejected('EMAIL_INVALID', 'Enter a valid email address.');
    }
    const labels = domain.split('.');
    for (let i = 0; i < labels.length; i++) {
      const suffix = labels.slice(i).join('.');
      if (reservedDomains.has(suffix)) rejected('EMAIL_PLACEHOLDER_NOT_ALLOWED', 'Use a real email address where you can receive booking updates.');
      if (disposableDomains.has(suffix)) rejected('EMAIL_DISPOSABLE_NOT_ALLOWED', 'Temporary or disposable email addresses are not accepted. Use your personal or business email.');
    }
    const local = trimmed.slice(0, at).split('+')[0];
    if (/^(test|testing|example|dummy|fake|asdf|qwerty|no-?reply)\d*$/.test(local)) {
      rejected('EMAIL_PLACEHOLDER_NOT_ALLOWED', 'Use a real email address where you can receive booking updates.');
    }
    if (!(await this.acceptsMail(domain))) {
      rejected('EMAIL_DOMAIN_UNDELIVERABLE', 'This email domain cannot receive mail. Check the spelling or use a different email address.');
    }
    return email;
  }

  private async acceptsMail(domain: string): Promise<boolean> {
    const cached = this.cache.get(domain);
    if (cached && cached.expires > Date.now()) return cached.valid;
    const pending = this.pending.get(domain);
    if (pending) return pending;
    if (this.pending.size >= 32) unavailable();
    const probe = this.probe(domain);
    this.pending.set(domain, probe);
    try { return await probe; }
    finally { this.pending.delete(domain); }
  }

  private async probe(domain: string): Promise<boolean> {
    let valid: boolean;
    try {
      const records = await this.lookup(domain);
      valid = records.some(record => !!record.exchange && record.exchange !== '.');
    } catch (error) {
      if (['ENOTFOUND', 'ENODATA'].includes((error as NodeJS.ErrnoException).code ?? '')) valid = false;
      else unavailable();
    }
    if (this.cache.size >= 512) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(domain, { valid, expires: Date.now() + (valid ? 300_000 : 60_000) });
    return valid;
  }
}
