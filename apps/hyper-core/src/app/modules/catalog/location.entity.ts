import { tableSchema } from '../../shared/database/table-schema';

export const locationEntity = tableSchema('shuttle_locations', {
  id: { type: 'int', primary: true, generated: 'increment' },
  type: { type: 'enum', enum: ['airport', 'city'] },
  name: { type: 'varchar', length: 255 },
  airport_id: { type: 'int', nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'uq_shuttle_location_type', columns: ['id', 'type'], unique: true },
    { name: 'idx_shuttle_locations_type_active', columns: ['type', 'active'] },
    { name: 'fk_shuttle_location_airport', columns: ['airport_id'] },
  ],
  foreignKeys: [{ name: 'fk_shuttle_location_airport', target: 'shuttle_locations',
    columnNames: ['airport_id'], referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }],
});
