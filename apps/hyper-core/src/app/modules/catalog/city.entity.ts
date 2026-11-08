import { tableSchema } from '../../shared/database/table-schema';

export const cityEntity = tableSchema('shuttle_cities', {
  id: { type: 'int', primary: true, generated: 'increment' },
  airport_id: { type: 'int', nullable: true },
  name: { type: 'varchar', length: 255 },
  region_name: { type: 'varchar', length: 255, nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_cities_airport', columns: ['airport_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_cities_airport', target: 'shuttle_airports',
      columnNames: ['airport_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
  ],
});
