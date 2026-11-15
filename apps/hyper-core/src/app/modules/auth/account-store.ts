import { UnauthorizedException } from '@nestjs/common';
import type { UserRole } from '@hyperlane-shuttle/api-contracts';

export type AccountKind = 'user' | 'driver' | 'admin';
export const ACCOUNT_TABLES = { user: 'shuttle_users', driver: 'shuttle_drivers', admin: 'shuttle_admins' } as const;
export const ACCOUNT_COLUMNS = 'id,role,account_type,full_name,company_name,email,phone,alt_phone,address,email_verified,phone_verified,is_active,password_hash';
export function accountProjection(kind: AccountKind): string {
  if (kind === 'admin') return "id,role,'admin' AS account_type,full_name,NULL AS company_name,email,NULL AS phone,NULL AS alt_phone,NULL AS address,0 AS email_verified,0 AS phone_verified,is_active,password_hash";
  if (kind === 'driver') return "id,'driver' AS role,'individual' AS account_type,full_name,NULL AS company_name,email,phone,alt_phone,NULL AS address,email_verified,phone_verified,is_active,password_hash";
  // Customer business type is determined by role, not stored twice.
  return ACCOUNT_COLUMNS.replace('account_type', "CASE role WHEN 'customer' THEN 'individual' WHEN 'hotel' THEN 'hotel' WHEN 'corporate' THEN 'corporate' END AS account_type");
}
export const ACCOUNT_SOURCE = Object.entries(ACCOUNT_TABLES).map(([kind, table]) => `SELECT ${accountProjection(kind as AccountKind)} FROM ${table}`).join(' UNION ALL ');
export function accountKind(role: UserRole): AccountKind {
  if (role === 'driver') return 'driver';
  if (['super_admin', 'airport_admin', 'dispatcher', 'read_only'].includes(role)) return 'admin';
  if (['customer', 'hotel', 'corporate'].includes(role)) return 'user';
  throw new UnauthorizedException('Unknown account role');
}
export function accountTable(kind: string) {
  if (!Object.prototype.hasOwnProperty.call(ACCOUNT_TABLES, kind)) throw new UnauthorizedException('Unknown account kind');
  return ACCOUNT_TABLES[kind as AccountKind];
}
