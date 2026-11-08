import { tableSchema } from '../../shared/database/table-schema';

export const tripEntity = tableSchema('shuttle_trips', {
  id: { type: 'int', primary: true, generated: 'increment' },
  route_id: { type: 'int' },
  trip_date: { type: 'date' },
  departure_time: { type: 'time', nullable: true },
  departure_minutes: { type: 'int', nullable: true },
  departure_time_text: { type: 'varchar', length: 10, nullable: true },
  driver_id: { type: 'int', nullable: true },
  vehicle_id: { type: 'int', nullable: true },
  fare: { type: 'decimal', precision: 10, scale: 2 },
  booking_cutoff_minutes: { type: 'int' },
  status: { type: 'enum', enum: ['scheduled','open','full','delayed','departed','completed','cancelled'] },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_trips_driver', columns: ['driver_id'] },
    { name: 'fk_shuttle_trips_route', columns: ['route_id'] },
    { name: 'fk_shuttle_trips_vehicle', columns: ['vehicle_id'] },
    { name: 'idx_shuttle_trips_route_date', columns: ['route_id', 'trip_date'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_trips_driver', target: 'shuttle_users',
      columnNames: ['driver_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_trips_route', target: 'shuttle_routes',
      columnNames: ['route_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_trips_vehicle', target: 'shuttle_vehicles',
      columnNames: ['vehicle_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
  ],
});
