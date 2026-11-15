import { tableSchema } from '../../shared/database/table-schema';

// Drivers retain the contacts and verification flags used for sign-in and dispatch.
export const driverEntity = tableSchema('shuttle_drivers', {
  id: { type: 'int', primary: true },
  account_kind: { type: 'varchar', length: 10, charset: 'ascii', collation: 'ascii_bin', default: 'driver' },
  full_name: { type: 'varchar', length: 255 },
  email: { type: 'varchar', length: 255 },
  phone: { type: 'varchar', length: 50, nullable: true },
  alt_phone: { type: 'varchar', length: 50, nullable: true },
  password_hash: { type: 'varchar', length: 255, select: false },
  phone_verified: { type: 'tinyint', width: 1, default: 0 },
  email_verified: { type: 'tinyint', width: 1, default: 0 },
  is_active: { type: 'tinyint', width: 1, default: 1 },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  indices: [{ name: 'email', columns: ['email'], unique: true }],
  foreignKeys: [{ name: 'fk_shuttle_drivers_identity', target: 'shuttle_account_identities',
    columnNames: ['id','email','account_kind'], referencedColumnNames: ['id','email','account_kind'],
    onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }],
});
export const adminEntity = tableSchema('shuttle_admins', {
  id: { type: 'int', primary: true },
  account_kind: { type: 'varchar', length: 10, charset: 'ascii', collation: 'ascii_bin', default: 'admin' },
  role: { type: 'enum', enum: ['super_admin','airport_admin','dispatcher','read_only'], default: 'read_only' },
  full_name: { type: 'varchar', length: 255 },
  email: { type: 'varchar', length: 255 },
  password_hash: { type: 'varchar', length: 255, select: false },
  is_active: { type: 'tinyint', width: 1, default: 1 },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  indices: [{ name: 'email', columns: ['email'], unique: true }],
  foreignKeys: [{ name: 'fk_shuttle_admins_identity', target: 'shuttle_account_identities',
    columnNames: ['id','email','account_kind'], referencedColumnNames: ['id','email','account_kind'],
    onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }],
});
export const accountIdentityEntity = tableSchema('shuttle_account_identities', {
  id: { type: 'int', primary: true, generated: 'increment' },
  email: { type: 'varchar', length: 255 },
  account_kind: { type: 'varchar', length: 10, charset: 'ascii', collation: 'ascii_bin' },
}, { indices: [
  { name: 'email', columns: ['email'], unique: true },
  { name: 'identity_binding', columns: ['id', 'email', 'account_kind'], unique: true },
] });
