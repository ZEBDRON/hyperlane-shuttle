import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { adminEmailAllowed } from '../../shared/email/admin-email-policy';
import { AdministratorQuery, AdministratorRole, CreateAdministratorInput, UpdateAdministratorInput } from './admin-accounts.dto';

type LockedAdmin = { id: number; role: AdministratorRole; is_active: number };

@Injectable()
export class AdminAccountsService {
  constructor(private readonly db: DataSource, private readonly config: ConfigService) {}

  async list(query: AdministratorQuery) {
    const where = ['1=1'], params: string[] = [];
    if (query.q) { where.push("LOCATE(LOWER(?),LOWER(CONCAT_WS(' ',full_name,email)))>0"); params.push(query.q); }
    if (query.role) { where.push('role=?'); params.push(query.role); }
    if (query.active) { where.push('is_active=?'); params.push(query.active === 'true' ? '1' : '0'); }
    const offset = (query.page - 1) * query.pageSize;
    if (!Number.isSafeInteger(offset)) throw new BadRequestException('Page is out of range');
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query(`SELECT COUNT(*) AS total FROM shuttle_admins WHERE ${where.join(' AND ')}`, params);
      const rows = await tx.query(`SELECT CAST(id AS CHAR) AS id,full_name AS fullName,email,role,is_active AS active
        FROM shuttle_admins WHERE ${where.join(' AND ')} ORDER BY full_name,id LIMIT ? OFFSET ?`, [...params, query.pageSize, offset]);
      return { items: rows.map(row => ({ ...row, active: Number(row.active) === 1 })), total: Number(count.total), page: query.page, pageSize: query.pageSize };
    });
  }

  // Serialize access changes so concurrent requests cannot remove every superadmin.
  private async lockDirectory(tx: EntityManager, actorId: string): Promise<LockedAdmin[]> {
    const admins: LockedAdmin[] = await tx.query('SELECT id,role,is_active FROM shuttle_admins ORDER BY id FOR UPDATE');
    const actor = admins.find(admin => String(admin.id) === actorId);
    if (!actor || actor.role !== 'super_admin' || Number(actor.is_active) !== 1) throw new ForbiddenException('An active superadmin is required');
    return admins;
  }

  async create(actorId: string, input: CreateAdministratorInput) {
    const email = input.email.trim().toLowerCase();
    if (!adminEmailAllowed(email, this.config.get<string>('appEnv'))) throw new BadRequestException('Use a hyperlane.ca Google account or sebinalb@gmail.com.');
    try {
      return await this.db.transaction(async tx => {
        const admins = await this.lockDirectory(tx, actorId);
        const [identity] = await tx.query('SELECT id,account_kind FROM shuttle_account_identities WHERE email=? FOR UPDATE', [email]);
        if (identity && (identity.account_kind !== 'admin' || admins.some(admin => String(admin.id) === String(identity.id)))) {
          throw new ConflictException('This email is already registered. Manage the existing administrator or use a different email.');
        }
        const id = identity?.id ?? (await tx.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES (?,'admin')", [email])).insertId;
        await tx.query(`INSERT INTO shuttle_admins (id,full_name,email,password_hash,role,is_active)
          VALUES (?,?,?,'!google-only',?,1)`, [id, input.fullName, email, input.role]);
        return { id: String(id), fullName: input.fullName, email, role: input.role, active: true };
      });
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw new ConflictException('This email is already registered.');
      throw error;
    }
  }

  private async changeAdmin(tx: EntityManager, admins: LockedAdmin[], actorId: string, id: string, input: UpdateAdministratorInput) {
    const target = admins.find(admin => String(admin.id) === id);
    if (!target) throw new NotFoundException('Administrator not found');
    const changed = target.role !== input.role || Number(target.is_active) !== Number(input.active);
    if (changed && target.role === 'super_admin' && Number(target.is_active) === 1 &&
        (input.role !== 'super_admin' || !input.active) &&
        !admins.some(admin => String(admin.id) !== id && admin.role === 'super_admin' && Number(admin.is_active) === 1)) {
      throw new ConflictException('At least one active superadmin must remain');
    }
    if (changed && actorId === id) throw new BadRequestException('You cannot change your own role or access');
    if (changed) {
      await tx.query('UPDATE shuttle_admins SET role=?,is_active=? WHERE id=?', [input.role, Number(input.active), id]);
      await this.invalidate(tx, id);
    }
    return { id, role: input.role, active: input.active };
  }

  private async invalidate(tx: EntityManager, id: string) {
    await tx.query('INSERT INTO hyper_core_auth_accounts (user_id,revision) VALUES (?,?) ON DUPLICATE KEY UPDATE revision=VALUES(revision)', [id, randomBytes(16)]);
    await tx.query('DELETE FROM hyper_core_otp_challenges WHERE user_id=?', [id]);
  }

  async update(actorId: string, id: string, input: UpdateAdministratorInput) {
    return this.db.transaction(async tx => this.changeAdmin(tx, await this.lockDirectory(tx, actorId), actorId, id, input));
  }

  // Retain driver/customer activation without bypassing administrator safeguards.
  async setActive(actorId: string, id: string, active: boolean) {
    return this.db.transaction(async tx => {
      const admins = await this.lockDirectory(tx, actorId);
      const admin = admins.find(item => String(item.id) === id);
      if (admin) return this.changeAdmin(tx, admins, actorId, id, { role: admin.role, active });
      const [identity] = await tx.query('SELECT account_kind FROM shuttle_account_identities WHERE id=? FOR UPDATE', [id]);
      const table = { user: 'shuttle_users', driver: 'shuttle_drivers' }[identity?.account_kind];
      if (!table) throw new NotFoundException('Account not found');
      const [target] = await tx.query(`SELECT is_active FROM ${table} WHERE id=? FOR UPDATE`, [id]);
      if (!target) throw new NotFoundException('Account not found');
      if (Number(target.is_active) !== Number(active)) {
        await tx.query(`UPDATE ${table} SET is_active=? WHERE id=?`, [Number(active), id]);
        await this.invalidate(tx, id);
      }
      return { id, active };
    });
  }
}
