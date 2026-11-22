import { tableSchema } from '../../shared/database/table-schema';

export const pickupPointEntity = tableSchema('shuttle_pickup_points', {
  id: { type: 'int', primary: true, generated: 'increment' },
  location_id: { type: 'int' },
  name: { type: 'varchar', length: 255 },
  is_default: { type: 'tinyint', width: 1 },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [{ name: 'idx_shuttle_pickup_location', columns: ['location_id'] }],
  foreignKeys: [{ name: 'fk_shuttle_pickup_location', target: 'shuttle_locations',
    columnNames: ['location_id'], referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }],
});
