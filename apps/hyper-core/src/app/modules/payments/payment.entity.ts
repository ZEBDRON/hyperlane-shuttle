import { tableSchema } from '../../shared/database/table-schema';

export const paymentEntity = tableSchema('shuttle_payments', {
  id: { type: 'int', primary: true, generated: 'increment' },
  booking_id: { type: 'int' },
  method: { type: 'enum', enum: ['card','manual','invoice','free'] },
  amount: { type: 'decimal', precision: 10, scale: 2 },
  status: { type: 'enum', enum: ['pending','paid','refunded','failed'] },
  reference: { type: 'varchar', length: 255, nullable: true },
  notes: { type: 'text', nullable: true },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_payments_booking', columns: ['booking_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_payments_booking', target: 'shuttle_bookings',
      columnNames: ['booking_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
  ],
});
