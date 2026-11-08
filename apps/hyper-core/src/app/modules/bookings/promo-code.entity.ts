import { tableSchema } from '../../shared/database/table-schema';

export const promoCodeEntity = tableSchema('shuttle_promo_codes', {
  id: { type: 'int', primary: true, generated: 'increment' },
  code: { type: 'varchar', length: 80 },
  code_type: { type: 'enum', enum: ['promo','free_ride','medical_support','sponsored_ride','hotel_discount','corporate_discount'] },
  discount_type: { type: 'enum', enum: ['amount','percent','free'] },
  value: { type: 'decimal', precision: 10, scale: 2 },
  usage_limit: { type: 'int', nullable: true },
  used_count: { type: 'int' },
  expires_at: { type: 'date', nullable: true },
  notes: { type: 'text', nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'code', columns: ['code'], unique: true },
  ],
});
