import { tableSchema } from '../../shared/database/table-schema';

export enum PassengerStatus {
  Pending = 'pending',
  Boarded = 'boarded',
  DroppedOff = 'dropped_off',
  NoShow = 'no_show',
  Cancelled = 'cancelled',
}

export const bookingPassengerEntity = tableSchema('shuttle_booking_passengers', {
  id: { type: 'int', primary: true, generated: 'increment' },
  booking_id: { type: 'int' },
  full_name: { type: 'varchar', length: 255 },
  email: { type: 'varchar', length: 255, nullable: true },
  phone: { type: 'varchar', length: 50, nullable: true },
  notes: { type: 'text', nullable: true },
  checkin_status: { type: 'enum', enum: Object.values(PassengerStatus), default: PassengerStatus.Pending },
  checked_by_driver_id: { type: 'int', nullable: true },
  checked_at: { type: 'datetime', nullable: true },
  dropped_off_at: { type: 'datetime', nullable: true },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_passengers_booking', columns: ['booking_id'] },
    { name: 'fk_shuttle_passengers_driver', columns: ['checked_by_driver_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_passengers_booking', target: 'shuttle_bookings',
      columnNames: ['booking_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_passengers_driver', target: 'shuttle_account_identities',
      columnNames: ['checked_by_driver_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
  ],
});
