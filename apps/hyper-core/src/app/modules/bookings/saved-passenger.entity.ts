import { tableSchema } from '../../shared/database/table-schema';

export const savedPassengerEntity = tableSchema('shuttle_saved_passengers', {
  id: { type: 'int', primary: true, generated: 'increment' },
  user_id: { type: 'int' },
  full_name: { type: 'varchar', length: 255 },
  phone: { type: 'varchar', length: 50, nullable: true },
  notes: { type: 'text', nullable: true },
  created_at: { type: 'timestamp', nullable: true },
}, {
  indices: [
    { name: 'fk_shuttle_saved_passengers_user', columns: ['user_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_saved_passengers_user', target: 'shuttle_account_identities',
      columnNames: ['user_id'], referencedColumnNames: ['id'],
      onDelete: 'CASCADE', onUpdate: 'RESTRICT',
    },
  ],
});
