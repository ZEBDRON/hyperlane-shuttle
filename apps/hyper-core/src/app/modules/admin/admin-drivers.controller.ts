import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { SHARED_DRIVER_PHONE } from '../../shared/phone-policy';
import { ADMIN_ROLES } from './admin.roles';

export class CreateDriverInput {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Matches(/\S/) @MaxLength(255) fullName!: string;
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail() @MaxLength(255) email!: string;
  @IsString() @MaxLength(32) phone!: string;
}

@Controller('admin/drivers')
@UseGuards(SessionGuard, RolesGuard)
@Roles(...ADMIN_ROLES)
export class AdminDriversController {
  constructor(private readonly db: DataSource) {}

  @Post()
  @Roles('super_admin')
  async create(@Req() request: AuthenticatedRequest, @Body() input: CreateDriverInput) {
    const parsed = parsePhoneNumberFromString(input.phone.trim(), 'CA');
    if (!parsed?.isValid() || parsed.ext) throw new BadRequestException('Enter a valid mobile phone number, including its country code.');
    const phone = parsed.number;
    const digits = phone.slice(1);
    const local = /^1\d{10}$/.test(digits) ? digits.slice(1) : digits;
    const email = input.email.trim().toLowerCase();
    try {
      return await this.db.transaction(async tx => {
        // Use the same lock order as account access changes, and serialize driver creation.
        const admins = await tx.query('SELECT id,role,is_active FROM shuttle_admins ORDER BY id FOR UPDATE');
        if (!admins.some(admin => String(admin.id) === request.principal.id && admin.role === 'super_admin' && Number(admin.is_active) === 1)) {
          throw new ForbiddenException('An active superadmin is required');
        }
        const matches = await tx.query(`SELECT id FROM shuttle_users WHERE phone_lookup IN (?,?) AND ? <> ?
          UNION ALL SELECT id FROM shuttle_drivers WHERE
          REGEXP_REPLACE(COALESCE(NULLIF(TRIM(phone),''),alt_phone,''), '[^0-9]', '') IN (?,?) LIMIT 1`, [digits, local, phone, SHARED_DRIVER_PHONE, digits, local]);
        if (matches.length) throw new ConflictException('This phone number is already registered. Use a unique driver phone number.');
        const identity = await tx.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES (?,'driver')", [email]);
        // Provisioned by a superadmin; the driver must still prove phone ownership with an SMS code.
        await tx.query(`INSERT INTO shuttle_drivers (id,full_name,email,phone,password_hash,phone_verified,is_active)
          VALUES (?,?,?,?,'!phone-otp-only',1,1)`, [identity.insertId, input.fullName.trim(), email, phone]);
        return { id: String(identity.insertId), fullName: input.fullName.trim(), phone, active: true };
      });
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw new ConflictException('This email is already registered. Use a different email.');
      throw error;
    }
  }

  @Get()
  list(@Query() query: PaginationDto) {
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query("SELECT COUNT(*) AS total FROM shuttle_drivers");
      const rows = await tx.query(`SELECT CAST(id AS CHAR) AS id,full_name AS fullName,phone,is_active AS active
        FROM shuttle_drivers ORDER BY full_name,id LIMIT ? OFFSET ?`,
      [query.pageSize, (query.page - 1) * query.pageSize]);
      return { items: rows.map(row => ({ ...row, active: Number(row.active) === 1 })), total: Number(count.total), page: query.page, pageSize: query.pageSize };
    });
  }
}
