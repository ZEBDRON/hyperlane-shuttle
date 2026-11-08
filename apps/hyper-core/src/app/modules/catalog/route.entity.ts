import { tableSchema } from '../../shared/database/table-schema';
import { routeProjection } from './route-projection';

export const routeEntity = tableSchema('shuttle_routes', {
  id: { type: 'int', primary: true, generated: 'increment' },
  from_type: { type: 'enum', enum: ['airport','city'] },
  from_id: { type: 'int' },
  to_type: { type: 'enum', enum: ['airport','city'] },
  to_id: { type: 'int' },
  route_name: { type: 'varchar', length: 255, nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
  airport_id: { type: 'int', asExpression: routeProjection.airport_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
  city_id: { type: 'int', asExpression: routeProjection.city_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
  direction: { type: 'varchar', length: 15, asExpression: routeProjection.direction, generatedType: 'STORED', nullable: true, insert: false, update: false },
}, {
  indices: [
    { name: 'fk_shuttle_routes_airport', columns: ['airport_id'] },
    { name: 'fk_shuttle_routes_city', columns: ['city_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_routes_airport', target: 'shuttle_airports', columnNames: ['airport_id'],
      referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_routes_city', target: 'shuttle_cities', columnNames: ['city_id'],
      referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
  ],
});
