import { tableSchema } from '../../shared/database/table-schema';

export const userEntity = tableSchema('shuttle_users', {
  id: { type: 'int', primary: true },
  account_kind: { type: 'varchar', length: 10, charset: 'ascii', collation: 'ascii_bin', default: 'user' },
  role: { type: 'enum', enum: ['customer','hotel','corporate'] },
  company_name: { type: 'varchar', length: 255, nullable: true },
  full_name: { type: 'varchar', length: 255 },
  email: { type: 'varchar', length: 255 },
  phone: { type: 'varchar', length: 50, nullable: true },
  phone_lookup: { type: 'varchar', length: 50, nullable: true, asExpression: "REGEXP_REPLACE(COALESCE(NULLIF(TRIM(phone),''),alt_phone,''), '[^0-9]', '')", generatedType: 'STORED', select: false, insert: false, update: false },
  alt_phone: { type: 'varchar', length: 50, nullable: true },
  address: { type: 'text', nullable: true },
  password_hash: { type: 'varchar', length: 255, select: false },
  phone_verified: { type: 'tinyint', width: 1 },
  email_verified: { type: 'tinyint', width: 1 },
  is_active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  foreignKeys: [{ name: 'fk_shuttle_users_identity', target: 'shuttle_account_identities', columnNames: ['id','email','account_kind'], referencedColumnNames: ['id','email','account_kind'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }],
  indices: [
    { name: 'idx_shuttle_users_phone_lookup', columns: ['phone_lookup'] },
    { name: 'email', columns: ['email'], unique: true },
  ],
});
