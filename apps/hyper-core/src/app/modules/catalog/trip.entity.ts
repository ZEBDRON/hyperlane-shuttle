import { tripLocationProjection } from './trip-location-projection';
import { tableSchema } from '../../shared/database/table-schema';

export const tripEntity = tableSchema('shuttle_trips', {
  id: { type: 'int', primary: true, generated: 'increment' },
  from_type: { type: 'enum', enum: ['airport', 'city'] },
  from_location_id: { type: 'int' },
  to_type: { type: 'enum', enum: ['airport', 'city'] },
  to_location_id: { type: 'int' },
  airport_id: { type: 'int', asExpression: tripLocationProjection.airport_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
  city_id: { type: 'int', asExpression: tripLocationProjection.city_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
  direction: { type: 'varchar', length: 15, asExpression: tripLocationProjection.direction, generatedType: 'STORED', nullable: true, insert: false, update: false },
  trip_date: { type: 'date' },
  departure_time: { type: 'time', nullable: true },
  seat_capacity: { type: 'int' },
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
    { name: 'fk_shuttle_trips_from', columns: ['from_location_id', 'from_type'] },
    { name: 'fk_shuttle_trips_to', columns: ['to_location_id', 'to_type'] },
    { name: 'fk_shuttle_trips_driver', columns: ['driver_id'] },
    { name: 'fk_shuttle_trips_vehicle', columns: ['vehicle_id'] },
    { name: 'idx_shuttle_trips_locations_date', columns: ['airport_id', 'city_id', 'direction', 'trip_date'] },
  ],
  foreignKeys: [
    { name: 'fk_shuttle_trips_from', target: 'shuttle_locations', columnNames: ['from_location_id', 'from_type'], referencedColumnNames: ['id', 'type'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    { name: 'fk_shuttle_trips_to', target: 'shuttle_locations', columnNames: ['to_location_id', 'to_type'], referencedColumnNames: ['id', 'type'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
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
