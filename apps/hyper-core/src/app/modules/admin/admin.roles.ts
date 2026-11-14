import type { UserRole } from '@hyperlane-shuttle/api-contracts';

export const ADMIN_ROLES: UserRole[] = ['super_admin', 'airport_admin', 'dispatcher', 'read_only'];
export const ADMIN_WRITE_ROLES: UserRole[] = ['super_admin', 'airport_admin', 'dispatcher'];
