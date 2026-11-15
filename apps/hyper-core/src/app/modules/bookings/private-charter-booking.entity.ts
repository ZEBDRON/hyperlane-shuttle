import { tripLocationProjection } from '../catalog/trip-location-projection';
import { tableSchema } from '../../shared/database/table-schema';

export const privateCharterBookingEntity = tableSchema('shuttle_private_charter_bookings', {
  id: { type: 'int', generated: 'increment' },
  booking_number: { type: 'varchar', length: 40 },
  from_type: { type: 'enum', enum: ['airport', 'city'] },
  from_location_id: { type: 'int' },
  to_type: { type: 'enum', enum: ['airport', 'city'] },
  to_location_id: { type: 'int' },
  airport_id: { type: 'int', asExpression: tripLocationProjection.airport_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
  city_id: { type: 'int', asExpression: tripLocationProjection.city_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
  direction: { type: 'varchar', length: 15, asExpression: tripLocationProjection.direction, generatedType: 'STORED', nullable: true, insert: false, update: false },
  trip_datetime: { type: 'datetime' },
  pickup_address: { type: 'text' },
  dropoff_address: { type: 'text' },
  booking_id: { type: 'int', primary: true },
}, {
  indices: [
    { name: 'fk_shuttle_charters_from', columns: ['from_location_id', 'from_type'] },
    { name: 'fk_shuttle_charters_to', columns: ['to_location_id', 'to_type'] },
    { name: 'booking_number', columns: ['booking_number'], unique: true },
    { name: 'uq_shuttle_charter_legacy_id', columns: ['id'], unique: true },
  ],
  foreignKeys: [
    { name: 'fk_shuttle_charters_from', target: 'shuttle_locations', columnNames: ['from_location_id', 'from_type'], referencedColumnNames: ['id', 'type'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    { name: 'fk_shuttle_charters_to', target: 'shuttle_locations', columnNames: ['to_location_id', 'to_type'], referencedColumnNames: ['id', 'type'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    {
      name: 'fk_shuttle_private_charters_booking', target: 'shuttle_bookings',
      columnNames: ['booking_number'], referencedColumnNames: ['booking_number'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_charter_primary_booking', target: 'shuttle_bookings',
      columnNames: ['booking_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
  ],
});
