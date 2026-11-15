import { tableSchema } from '../../shared/database/table-schema';

export const messageEntity = tableSchema('shuttle_messages', {
  id: { type: 'int', primary: true, generated: 'increment' },
  trip_id: { type: 'int', nullable: true },
  booking_id: { type: 'int', nullable: true },
  sent_by_user_id: { type: 'int', nullable: true },
  channel: { type: 'enum', enum: ['email','sms','both','whatsapp'] },
  target_type: { type: 'varchar', length: 80, nullable: true },
  subject: { type: 'varchar', length: 255, nullable: true },
  message: { type: 'text' },
  recipient_count: { type: 'int' },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_messages_booking', columns: ['booking_id'] },
    { name: 'fk_shuttle_messages_trip', columns: ['trip_id'] },
    { name: 'fk_shuttle_messages_user', columns: ['sent_by_user_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_messages_booking', target: 'shuttle_bookings',
      columnNames: ['booking_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_messages_trip', target: 'shuttle_trips',
      columnNames: ['trip_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_messages_user', target: 'shuttle_account_identities',
      columnNames: ['sent_by_user_id'], referencedColumnNames: ['id'],
      onDelete: 'SET NULL', onUpdate: 'RESTRICT',
    },
  ],
});
