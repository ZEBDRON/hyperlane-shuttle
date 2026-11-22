import { tableSchema } from '../../shared/database/table-schema';

export const tripEntity = tableSchema('shuttle_trips', {
  id: { type: 'int', primary: true, generated: 'increment' },
  from_location_id: { type: 'int' },
  to_location_id: { type: 'int' },
  trip_date: { type: 'date' },
  departure_time: { type: 'time', nullable: true },
  seat_capacity: { type: 'int' },
  driver_id: { type: 'int', nullable: true },
  vehicle_id: { type: 'int', nullable: true },
  fare: { type: 'decimal', precision: 10, scale: 2 },
  status: { type: 'enum', enum: ['draft', 'open', 'departed', 'completed', 'cancelled'], default: 'draft' },
  estimated_departure_at: { type: 'datetime', nullable: true },
  created_at: { type: 'timestamp', nullable: true },
  updated_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_trips_from', columns: ['from_location_id'] },
    { name: 'fk_shuttle_trips_to', columns: ['to_location_id'] },
    { name: 'fk_shuttle_trips_driver', columns: ['driver_id'] },
    { name: 'fk_shuttle_trips_vehicle', columns: ['vehicle_id'] },
    { name: 'idx_shuttle_trips_locations_date', columns: ['from_location_id', 'to_location_id', 'trip_date'] },
  ],
  foreignKeys: [
    { name: 'fk_shuttle_trips_from', target: 'shuttle_locations', columnNames: ['from_location_id'], referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    { name: 'fk_shuttle_trips_to', target: 'shuttle_locations', columnNames: ['to_location_id'], referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    {
      name: 'fk_shuttle_trips_driver', target: 'shuttle_drivers',
      columnNames: ['driver_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_trips_vehicle', target: 'shuttle_vehicles',
      columnNames: ['vehicle_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
  ],
});
