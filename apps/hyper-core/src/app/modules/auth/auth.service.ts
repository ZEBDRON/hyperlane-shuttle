import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare, hash } from 'bcryptjs';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Request } from 'express';
import { DataSource, EntityManager } from 'typeorm';
import { AccountProfile, AuthSession, UserRole } from '@hyperlane-shuttle/api-contracts';
import { SHARED_DRIVER_PHONE } from '../../shared/phone-policy';
import { Configuration } from '../../shared/configuration/configuration';
import { CustomerEmailPolicy } from '../../shared/email/customer-email-policy';
import { adminEmailAllowed } from '../../shared/email/admin-email-policy';
import { CustomerRegisterInput, LoginInput, OtpChannel, OtpRequestInput, OtpVerifyInput, PasswordInput, ProfileInput, RegisterInput } from './auth.dto';
import { OtpDelivery } from './otp-delivery';
import { ACCOUNT_COLUMNS, ACCOUNT_SOURCE, accountKind, accountTable, accountProjection } from './account-store';

type Account = {
  id: number; role: UserRole; account_type: AccountProfile['accountType'];
  full_name: string; company_name: string | null; email: string; phone: string | null;
  alt_phone: string | null; address: string | null;
  email_verified: number; phone_verified: number; is_active: number; password_hash: string; revision: string | null;
};

const columns = ACCOUNT_COLUMNS;
const staffSessionLifetimeMs = 15 * 24 * 60 * 60 * 1000;
const sessionAccount = `SELECT ${columns}, HEX(a.revision) AS revision FROM (${ACCOUNT_SOURCE}) u
  LEFT JOIN hyper_core_auth_accounts a ON a.user_id=u.id`;
const dummyHash = hash('dummy-login-placeholder', 12);
const bcryptFormat = /^\$2[aby]\$(?:0[4-9]|1[0-6])\$[./A-Za-z0-9]{53}$/;
const phoneDigits = "REGEXP_REPLACE(COALESCE(NULLIF(TRIM(phone),''),alt_phone,''), '[^0-9]', '')";

function normalizedPhone(value: string) {
  if (!/^\+?[\d ().-]{7,32}$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (!value.startsWith('+') && digits.length === 10) return '+1' + digits;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  if (!value.startsWith('+') && !(digits.length === 11 && digits.startsWith('1'))) return null;
  return '+' + digits;
}

function profile(user: Account): AccountProfile {
  return {
    id: String(user.id), role: user.role, accountType: user.account_type, fullName: user.full_name,
    companyName: user.company_name, email: user.email, phone: user.phone, altPhone: user.alt_phone,
    address: user.address, emailVerified: user.email_verified === 1, phoneVerified: user.phone_verified === 1,
  };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly secret: string;
  private readonly otp: Configuration['otp'];
  private readonly emailPolicy: CustomerEmailPolicy;

  constructor(private readonly db: DataSource, private readonly config: ConfigService, private readonly delivery: OtpDelivery) {
    this.secret = config.getOrThrow<Configuration['session']>('session').secret;
    this.otp = config.getOrThrow<Configuration['otp']>('otp');
    this.emailPolicy = new CustomerEmailPolicy(config.get?.('appEnv'));
  }

  async register(input: RegisterInput, ip: string) {
    await this.limit('register', ip, 8);
    const phone = normalizedPhone(input.phone);
    if (!phone) throw new BadRequestException('Enter a valid international phone number');
    const email = await this.emailPolicy.validate(input.email);
    const password = await this.newHash(input.password);
    try {
      await this.db.transaction(async tx => {
        // Lock this identity before checking legacy phone rows. PHP accounts can still have duplicate phones.
        const key = this.digest('register-phone', phone);
        await tx.query(`INSERT INTO hyper_core_auth_limits VALUES (?,0,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)
          ON DUPLICATE KEY UPDATE expires_at=VALUES(expires_at)`, [key]);
        if ((await this.findByContact(tx, 'phone', phone)).length) throw new ConflictException('Account already exists');
        const identity = await tx.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES (?,'user')", [email]);
        await tx.query(`INSERT INTO shuttle_users (id,role,full_name,email,phone,password_hash)
          VALUES (?,'customer',?,?,?,?)`, [identity.insertId, input.fullName, email, phone, password]);
      });
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw new ConflictException('Account already exists');
      throw error;
    }
    return { registered: true };
  }

  async login(request: Request, input: LoginInput, allowedRoles?: readonly UserRole[]) {
    const email = input.email.trim().toLowerCase();
    await this.limit('password-ip', request.ip ?? '', 60);
    await this.limit('password-account', email, 10);
    const [user] = await this.db.query(`${sessionAccount} WHERE u.email=? LIMIT 1`, [email]) as Account[];
    if (!await this.verifyPassword(input.password, user?.password_hash) || !user?.is_active || accountKind(user.role) === 'admin' || (allowedRoles && !allowedRoles.includes(user.role))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    // Keep compatible PHP hashes during coexistence.
    return this.startSession(request, user);
  }

  async limitAdminGoogle(request: Request) {
    await this.limit('admin-google-ip', request.ip ?? '', 30);
  }

  async loginGoogleAdmin(request: Request, email: string) {
    const normalized = email.trim().toLowerCase();
    if (!adminEmailAllowed(normalized, this.config.get?.<string>('appEnv'))) {
      throw new UnauthorizedException({ code: 'GOOGLE_ADMIN_EMAIL_NOT_ALLOWED', message: 'Use a hyperlane.ca Google account or sebinalb@gmail.com.' });
    }
    await this.limit('admin-google-account', normalized, 10);
    const [user] = await this.db.query(`SELECT ${accountProjection('admin')}, HEX(a.revision) AS revision
      FROM shuttle_admins u LEFT JOIN hyper_core_auth_accounts a ON a.user_id=u.id WHERE u.email=? LIMIT 1`, [normalized]) as Account[];
    if (!user) throw new UnauthorizedException({ code: 'GOOGLE_ADMIN_NOT_FOUND', message: 'No admin account is registered for this Google email. Ask an administrator to add your account.' });
    if (user.is_active !== 1) throw new UnauthorizedException({ code: 'GOOGLE_ADMIN_INACTIVE', message: 'Your admin account is inactive. Contact an administrator to restore access.' });
    if (!['super_admin', 'airport_admin', 'dispatcher', 'read_only'].includes(user.role)) {
      throw new UnauthorizedException({ code: 'GOOGLE_ADMIN_ROLE_INVALID', message: 'This account does not have admin access.' });
    }
    return this.startSession(request, user);
  }

  async registerCustomer(request: Request, input: CustomerRegisterInput) {
    await this.register({ ...input, password: randomBytes(32).toString('hex') }, request.ip ?? '');
    return this.requestOtp(request, { channel: 'phone', identifier: input.phone });
  }

  async requestOtp(request: Request, input: OtpRequestInput, driverOnly = false) {
    await this.limit('otp-ip', request.ip ?? '', 20);
    const channel = input.channel;
    const contact = channel === 'email' ? input.identifier.toLowerCase() : normalizedPhone(input.identifier);
    const id = randomBytes(16);
    const result = { challengeId: id.toString('hex') };
    if (!contact || (channel === 'email' && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(contact))) {
      throw new BadRequestException('Enter a valid phone number or email address');
    }
    await this.limit('otp-contact', channel + ':' + contact, 3);
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    await this.db.transaction(async tx => {
      const users = await this.findByContact(tx, channel, contact, driverOnly);
      if (!users.length) throw new NotFoundException({ code: 'OTP_ACCOUNT_NOT_FOUND', message: 'No Account Found. Please create an account or use a different phone number.' });
      if (users.length !== 1) throw new ConflictException({ code: 'OTP_ACCOUNT_AMBIGUOUS', message: 'Multiple accounts match these details. Please contact support.' });
      if (users[0].is_active !== 1) throw new ForbiddenException({ code: 'OTP_ACCOUNT_INACTIVE', message: 'Your account is inactive. Please contact support.' });
      const user = await this.loadAccount(tx, String(users[0].id), true);
      if (!user?.is_active || (driverOnly && user.role !== 'driver') || this.contact(user, channel) !== contact) throw new ConflictException({ code: 'OTP_ACCOUNT_CHANGED', message: 'Your account details changed. Please request a new code.' });
      if (!this.otpAllowed(user, channel)) throw new ForbiddenException({ code: 'OTP_NOT_ALLOWED', message: 'This account requires a verified contact for code sign-in. Please sign in with your password.' });
      await tx.query(`INSERT INTO hyper_core_otp_challenges
        (user_id,channel,id,proof,contact_hash,session_hash,expires_at,remaining)
        VALUES (?,?,?,?,?,?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),?)
        ON DUPLICATE KEY UPDATE id=VALUES(id),proof=VALUES(proof),contact_hash=VALUES(contact_hash),
          session_hash=VALUES(session_hash),expires_at=VALUES(expires_at),remaining=VALUES(remaining)`,
      [user.id, channel, id, this.digest('otp', result.challengeId, code), this.digest('contact', contact),
        this.digest('session', request.sessionID), this.otp.ttl, this.otp.attempts]);
    });
    let accepted = false;
    try { accepted = await this.delivery.send(channel, contact, code); }
    catch { this.logger.warn('otp_delivery_failed'); }
    if (!accepted) {
      // Match the exact challenge so a failed send cannot delete a concurrent resend.
      await this.db.query('DELETE FROM hyper_core_otp_challenges WHERE id=?', [id]);
      throw new HttpException({ code: 'OTP_DELIVERY_FAILED', message: 'We could not send your login code. Please try again or contact support.' }, 503);
    }
    return result;
  }

  async cancelOtp(request: Request) {
    await this.db.query('DELETE FROM hyper_core_otp_challenges WHERE session_hash=?', [
      this.digest('session', request.sessionID),
    ]);
  }

  async verifyOtp(request: Request, input: OtpVerifyInput, driverOnly = false) {
    await this.limit('otp-verify-ip', request.ip ?? '', 60);
    const id = Buffer.from(input.challengeId, 'hex');
    const user = await this.db.transaction(async tx => {
      const [candidate] = await tx.query('SELECT user_id FROM hyper_core_otp_challenges WHERE id=?', [id]);
      if (!candidate) return null;
      const account = await this.loadAccount(tx, String(candidate.user_id), true);
      const [challenge] = await tx.query(`SELECT channel, proof, contact_hash, session_hash, remaining
        FROM hyper_core_otp_challenges WHERE id=? AND expires_at>UTC_TIMESTAMP(3) FOR UPDATE`, [id]);
      if (!account?.is_active || !challenge?.remaining ||
          !timingSafeEqual(challenge.session_hash, this.digest('session', request.sessionID))) return null;
      const channel = challenge.channel as OtpChannel;
      if (driverOnly && (account.role !== 'driver' || channel !== 'phone')) return null;
      if (!this.otpAllowed(account, channel)) return null;
      const contact = this.contact(account, channel);
      if (!contact || !timingSafeEqual(challenge.contact_hash, this.digest('contact', contact))) return null;
      if (!timingSafeEqual(challenge.proof, this.digest('otp', input.challengeId, input.code))) {
        await tx.query('UPDATE hyper_core_otp_challenges SET remaining=remaining-1 WHERE id=?', [id]);
        return null;
      }
      await tx.query('DELETE FROM hyper_core_otp_challenges WHERE id=?', [id]);
      const flag = channel === 'email' ? 'email_verified' : 'phone_verified';
      await tx.query(`UPDATE ${accountTable(accountKind(account.role))} SET ${flag}=1 WHERE id=?`, [account.id]);
      account[flag] = 1;
      return account;
    });
    if (!user) throw new UnauthorizedException('Invalid or expired verification code');
    return this.startSession(request, user);
  }

  async principal(request: Request) {
    const { userId, authVersion } = request.session;
    if (!userId || !authVersion) return null;
    const expiresAt = request.session.adminExpiresAt ?? request.session.driverExpiresAt;
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      await this.logout(request);
      return null;
    }
    const user = await this.loadAccount(this.db.manager, userId);
    if (!user?.is_active || authVersion !== this.version(user)) {
      await this.logout(request);
      return null;
    }
    return profile(user);
  }

  async updateProfile(id: string, input: ProfileInput) {
    const current = await this.loadAccount(this.db.manager, id);
    if (!current?.is_active) throw new UnauthorizedException();
    if (accountKind(current.role) === 'admin') {
      if (input.companyName !== undefined || input.address !== undefined || input.altPhone !== undefined) {
        throw new BadRequestException('Admin profiles support only fullName');
      }
      await this.db.query('UPDATE shuttle_admins SET full_name=? WHERE id=? AND is_active=1', [input.fullName, id]);
    } else if (accountKind(current.role) === 'driver') {
      if (input.companyName !== undefined || input.address !== undefined) throw new BadRequestException('Driver profiles support only fullName and altPhone');
      await this.db.query('UPDATE shuttle_drivers SET full_name=?,alt_phone=? WHERE id=? AND is_active=1', [input.fullName, input.altPhone ?? null, id]);
    } else await this.db.query(`UPDATE ${accountTable(accountKind(current.role))} SET full_name=?,company_name=?,address=?,alt_phone=?
      WHERE id=? AND is_active=1`, [input.fullName, input.companyName ?? null, input.address ?? null, input.altPhone ?? null, id]);
    const user = await this.loadAccount(this.db.manager, id);
    if (!user?.is_active) throw new UnauthorizedException();
    return profile(user);
  }

  async changePassword(request: Request, id: string, input: PasswordInput) {
    await this.limit('password-change', id, 10);
    const user = await this.loadAccount(this.db.manager, id);
    if (!user?.is_active || !await this.verifyPassword(input.currentPassword, user.password_hash)) {
      throw new UnauthorizedException('Invalid current password');
    }
    const password = await this.newHash(input.newPassword);
    await this.db.transaction(async tx => {
      const changed = await tx.query(`UPDATE ${accountTable(accountKind(user.role))} SET password_hash=?
        WHERE id=? AND is_active=1 AND BINARY password_hash=?`, [password, id, user.password_hash]);
      if (changed.affectedRows !== 1) throw new ConflictException('Account changed. Sign in again');
      await tx.query('DELETE FROM hyper_core_otp_challenges WHERE user_id=?', [id]);
    });
    user.password_hash = password;
    return this.startSession(request, user);
  }

  async setActive(actorId: string, userId: string, active: boolean) {
    if (!/^[1-9]\d{0,9}$/.test(userId) || actorId === userId) throw new BadRequestException('Invalid account ID');
    return this.db.transaction(async tx => {
      const account = await this.loadAccount(tx, userId, true);
      if (!account) throw new NotFoundException('Account not found');
      if (account.is_active !== Number(active)) {
        await tx.query(`UPDATE ${accountTable(accountKind(account.role))} SET is_active=?
          WHERE id=?`, [Number(active), userId]);
        await tx.query(`INSERT INTO hyper_core_auth_accounts VALUES (?,?)
          ON DUPLICATE KEY UPDATE revision=VALUES(revision)`, [userId, randomBytes(16)]);
        await tx.query('DELETE FROM hyper_core_otp_challenges WHERE user_id=?', [userId]);
      }
      return { id: userId, active };
    });
  }

  async logout(request: Request) {
    await new Promise<void>((resolve, reject) => request.session.destroy(error => error ? reject(error) : resolve()));
  }

  private async startSession(request: Request, user: Account): Promise<AuthSession> {
    await new Promise<void>((resolve, reject) => request.session.regenerate(error => error ? reject(error) : resolve()));
    const kind = accountKind(user.role);
    if (kind === 'admin' || kind === 'driver') {
      request.session.cookie.maxAge = staffSessionLifetimeMs;
      // Keep a fixed sign-in deadline even when express-session touches the store expiry.
      const expiresAt = request.session.cookie.expires!.getTime();
      if (kind === 'admin') request.session.adminExpiresAt = expiresAt;
      else request.session.driverExpiresAt = expiresAt;
    }
    request.session.userId = String(user.id);
    request.session.authVersion = this.version(user);
    request.session.csrfToken = randomBytes(32).toString('hex');
    await new Promise<void>((resolve, reject) => request.session.save(error => error ? reject(error) : resolve()));
    return { profile: profile(user), csrfToken: request.session.csrfToken };
  }

  private async limit(scope: string, value: string, max: number) {
    const key = this.digest('limit', scope, value);
    const permitted = await this.db.transaction(async tx => {
      await tx.query(`INSERT INTO hyper_core_auth_limits VALUES (?,1,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)
        ON DUPLICATE KEY UPDATE
        attempts=IF(expires_at<=UTC_TIMESTAMP(3),1,LEAST(attempts+1,1000)),
        expires_at=IF(expires_at<=UTC_TIMESTAMP(3),VALUES(expires_at),expires_at)`, [key]);
      const [row] = await tx.query('SELECT attempts FROM hyper_core_auth_limits WHERE scope_hash=?', [key]);
      return row.attempts <= max;
    });
    if (randomInt(64) === 0) {
      await this.db.query('DELETE FROM hyper_core_auth_limits WHERE expires_at<UTC_TIMESTAMP(3) LIMIT 500');
      await this.db.query('DELETE FROM hyper_core_otp_challenges WHERE expires_at<UTC_TIMESTAMP(3) LIMIT 500');
    }
    if (!permitted) throw new HttpException('Too many attempts. Try again later', 429);
  }

  private async findByContact(tx: EntityManager, channel: OtpChannel, contact: string, driverOnly = false): Promise<Account[]> {
    if (channel === 'email') return tx.query(`SELECT ${columns} FROM (${ACCOUNT_SOURCE}) u WHERE email=? LIMIT 2`, [contact]);
    const digits = contact.slice(1);
    const local = /^1\d{10}$/.test(digits) ? digits.slice(1) : digits;
    const drivers = `SELECT ${accountProjection('driver')} FROM shuttle_drivers WHERE ${phoneDigits} IN (?,?)`;
    if (driverOnly) return tx.query(`${drivers} LIMIT 2`, [digits, local]);
    if (contact === SHARED_DRIVER_PHONE) {
      // Keep booking sign-in on the customer account; the Driver app uses driverOnly above.
      const customers = await tx.query(`SELECT ${accountProjection('user')} FROM shuttle_users WHERE phone_lookup IN (?,?) LIMIT 2`, [digits, local]);
      if (customers.length) return customers;
      return tx.query(`${drivers} LIMIT 2`, [digits, local]);
    }
    // Filter each concrete table before combining matches so user lookups can use the index.
    // Keep two matches across account types to reject ambiguous phone numbers.
    return tx.query(`SELECT ${accountProjection('user')} FROM shuttle_users WHERE phone_lookup IN (?,?)
      UNION ALL ${drivers}
      LIMIT 2`, [digits, local, digits, local]);
  }

  private async loadAccount(tx: EntityManager, id: string, lock = false) {
    // Lock the canonical identity before the concrete account. Never lock a UNION-derived table.
    const [identity] = await tx.query(`SELECT account_kind FROM shuttle_account_identities WHERE id=?${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!identity) return undefined;
    const table = accountTable(identity.account_kind);
    const [account] = await tx.query(`SELECT ${accountProjection(identity.account_kind)},HEX(a.revision) AS revision FROM ${table} u
      LEFT JOIN hyper_core_auth_accounts a ON a.user_id=u.id WHERE u.id=?${lock ? ' FOR UPDATE' : ''}`, [id]);
    return account as Account | undefined;
  }

  private otpAllowed(user: Account, channel: OtpChannel) {
    if (accountKind(user.role) === 'admin') return false;
    // Drivers may use OTP on previously verified contacts. Admins use Google only.
    return ['customer', 'hotel', 'corporate'].includes(user.role) ||
      (channel === 'email' ? user.email_verified === 1 : user.phone_verified === 1);
  }

  private contact(user: Account, channel: OtpChannel) {
    return channel === 'email' ? user.email.trim().toLowerCase() : normalizedPhone(user.phone?.trim() || user.alt_phone?.trim() || '');
  }

  private digest(...parts: string[]) {
    return createHmac('sha256', this.secret).update(JSON.stringify(parts)).digest();
  }

  private version(user: Account) {
    return this.digest('auth-version', String(user.id), user.password_hash, user.revision ?? '').toString('hex');
  }

  private async verifyPassword(password: string, stored?: string) {
    const valid = !!stored && bcryptFormat.test(stored);
    const matches = await compare(password, valid ? stored : await dummyHash);
    return valid && matches;
  }

  private async newHash(password: string) {
    if (password.length < 12 || Buffer.byteLength(password) > 72 || password.includes('\0')) {
      throw new BadRequestException('Password must be at least 12 characters and at most 72 UTF-8 bytes');
    }
    return (await hash(password, 12)).replace(/^\$2b\$/, '$2y$');
  }
}
