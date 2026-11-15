import { tableSchema } from '../../shared/database/table-schema';

export const pickupPointEntity = tableSchema('shuttle_pickup_points', {
  id: { type: 'int', primary: true, generated: 'increment' },
  point_type: { type: 'enum', enum: ['airport','city'] },
  location_id: { type: 'int', nullable: true },
  airport_id: { type: 'int', nullable: true, asExpression: "CASE WHEN point_type='airport' THEN location_id END", generatedType: 'STORED', insert: false, update: false },
  city_id: { type: 'int', nullable: true, asExpression: "CASE WHEN point_type='city' THEN location_id END", generatedType: 'STORED', insert: false, update: false },
  name: { type: 'varchar', length: 255 },
  address: { type: 'text', nullable: true },
  is_default: { type: 'tinyint', width: 1 },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  user_address_id: { type: 'bigint', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_point_location', columns: ['location_id', 'point_type'] },
    { name: 'fk_shuttle_point_address', columns: ['user_address_id'] },
  ],
  foreignKeys: [
    { name: 'fk_shuttle_point_location', target: 'shuttle_locations', columnNames: ['location_id', 'point_type'], referencedColumnNames: ['id', 'type'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    {
      name: 'fk_shuttle_point_address', target: 'shuttle_user_addresses',
      columnNames: ['user_address_id'], referencedColumnNames: ['id'],
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
  ],
});
