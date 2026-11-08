import { tableSchema } from '../../shared/database/table-schema';

export const privateCharterBookingEntity = tableSchema('shuttle_private_charter_bookings', {
  id: { type: 'int', primary: true, generated: 'increment' },
  booking_number: { type: 'varchar', length: 40 },
  route_id: { type: 'int' },
  trip_datetime: { type: 'datetime' },
  pickup_address: { type: 'text' },
  dropoff_address: { type: 'text' },
  booking_id: { type: 'int', nullable: true, primary: false },
}, {
  indices: [
    { name: 'booking_number', columns: ['booking_number'], unique: true },
    { name: 'fk_shuttle_private_charters_route', columns: ['route_id'] },
    { name: 'uq_shuttle_charter_booking_id', columns: ['booking_id'], unique: true },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_private_charters_booking', target: 'shuttle_bookings',
      columnNames: ['booking_number'], referencedColumnNames: ['booking_number'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_private_charters_route', target: 'shuttle_routes',
      columnNames: ['route_id'], referencedColumnNames: ['id'],
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_charter_booking_id', target: 'shuttle_bookings',
      columnNames: ['booking_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
  ],
});
