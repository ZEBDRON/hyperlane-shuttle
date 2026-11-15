import { tableSchema } from '../../shared/database/table-schema';

export const userAddressEntity = tableSchema('shuttle_user_addresses', {
  id: { type: 'bigint', primary: true, generated: 'increment' },
  user_id: { type: 'int' },
  recipient_name: { type: 'varchar', length: 255 },
  address_line1: { type: 'varchar', length: 255 },
  city: { type: 'varchar', length: 100 },
  province: { type: 'varchar', length: 50 },
  postal_code: { type: 'varchar', length: 10 },
  country: { type: 'char', length: 2 },
  google_place_id: { type: 'varchar', length: 255, nullable: true },
  latitude: { type: 'decimal', precision: 10, scale: 8, nullable: true },
  longitude: { type: 'decimal', precision: 11, scale: 8, nullable: true },
  is_default: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_address_user', columns: ['user_id'] },
    { name: 'idx_city', columns: ['city'] },
    { name: 'idx_postal', columns: ['postal_code'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_address_user', target: 'shuttle_account_identities',
      columnNames: ['user_id'], referencedColumnNames: ['id'],
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
  ],
});
