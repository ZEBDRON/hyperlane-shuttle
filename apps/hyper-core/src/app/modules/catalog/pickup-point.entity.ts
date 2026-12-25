import { tableSchema } from '../../shared/database/table-schema';

export const pickupPointEntity = tableSchema('shuttle_pickup_points', {
  id: { type: 'int', primary: true, generated: 'increment' },
  location_id: { type: 'int' },
  name: { type: 'varchar', length: 255 },
  street_address: { type: 'varchar', length: 255, nullable: true },
  meeting_instructions: { type: 'varchar', length: 500, nullable: true },
  google_place_id: { type: 'varchar', length: 255, nullable: true },
  latitude: { type: 'decimal', precision: 10, scale: 8, nullable: true },
  longitude: { type: 'decimal', precision: 11, scale: 8, nullable: true },
  google_coordinates_expires_at: { type: 'datetime', precision: 3, nullable: true },
  is_default: { type: 'tinyint', width: 1 },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [{ name: 'idx_shuttle_pickup_location', columns: ['location_id'] }],
  foreignKeys: [{ name: 'fk_shuttle_pickup_location', target: 'shuttle_locations',
    columnNames: ['location_id'], referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }],
});
