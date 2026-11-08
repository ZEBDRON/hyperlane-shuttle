import { tableSchema } from '../../shared/database/table-schema';

export const pickupPointEntity = tableSchema('shuttle_pickup_points', {
  id: { type: 'int', primary: true, generated: 'increment' },
  point_type: { type: 'enum', enum: ['airport','city'] },
  airport_id: { type: 'int', nullable: true },
  city_id: { type: 'int', nullable: true },
  name: { type: 'varchar', length: 255 },
  address: { type: 'text', nullable: true },
  is_default: { type: 'tinyint', width: 1 },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  user_address_id: { type: 'bigint', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_points_airport', columns: ['airport_id'] },
    { name: 'fk_shuttle_points_city', columns: ['city_id'] },
    { name: 'fk_shuttle_point_address', columns: ['user_address_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_points_airport', target: 'shuttle_airports',
      columnNames: ['airport_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_points_city', target: 'shuttle_cities',
      columnNames: ['city_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_point_address', target: 'shuttle_user_addresses',
      columnNames: ['user_address_id'], referencedColumnNames: ['id'],
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
  ],
});
