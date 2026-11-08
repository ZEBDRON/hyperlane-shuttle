import { tableSchema } from '../../shared/database/table-schema';

export const vehicleEntity = tableSchema('shuttle_vehicles', {
  id: { type: 'int', primary: true, generated: 'increment' },
  unit_number: { type: 'varchar', length: 100 },
  plate_number: { type: 'varchar', length: 100, nullable: true },
  make_model: { type: 'varchar', length: 255, nullable: true },
  colour: { type: 'varchar', length: 100, nullable: true },
  passenger_capacity: { type: 'int' },
  description: { type: 'text', nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
});
