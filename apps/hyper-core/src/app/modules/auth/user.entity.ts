import { tableSchema } from '../../shared/database/table-schema';

export const userEntity = tableSchema('shuttle_users', {
  id: { type: 'int', primary: true, generated: 'increment' },
  role: { type: 'enum', enum: ['super_admin','airport_admin','dispatcher','driver','read_only','customer','hotel','corporate'] },
  account_type: { type: 'enum', enum: ['individual','hotel','corporate','admin'] },
  company_name: { type: 'varchar', length: 255, nullable: true },
  full_name: { type: 'varchar', length: 255 },
  email: { type: 'varchar', length: 255 },
  phone: { type: 'varchar', length: 50, nullable: true },
  alt_phone: { type: 'varchar', length: 50, nullable: true },
  address: { type: 'text', nullable: true },
  password_hash: { type: 'varchar', length: 255, select: false },
  otp_code: { type: 'varchar', length: 12, nullable: true, select: false },
  otp_channel: { type: 'enum', enum: ['phone','email'], nullable: true },
  otp_expires_at: { type: 'datetime', nullable: true },
  phone_verified: { type: 'tinyint', width: 1 },
  email_verified: { type: 'tinyint', width: 1 },
  is_active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'email', columns: ['email'], unique: true },
  ],
});
