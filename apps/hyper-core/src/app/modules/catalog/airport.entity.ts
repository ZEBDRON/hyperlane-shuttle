import { tableSchema } from '../../shared/database/table-schema';

export const airportEntity = tableSchema('shuttle_airports', {
  id: { type: 'int', primary: true, generated: 'increment' },
  name: { type: 'varchar', length: 255 },
  code: { type: 'varchar', length: 30, nullable: true },
  region_name: { type: 'varchar', length: 255, nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
});
