import { EntitySchema } from 'typeorm';

import type { EntitySchemaColumnOptions, EntitySchemaOptions } from 'typeorm';

type Columns = Record<string, EntitySchemaColumnOptions>;
type Row<C extends Columns> = {
  [K in keyof C]: (
    C[K]['type'] extends 'int' | 'tinyint' ? number :
    C[K]['type'] extends 'datetime' | 'timestamp' ? Date :
    C[K]['enum'] extends readonly (infer Value)[] ? Value : string
  ) | (C[K]['nullable'] extends true ? null : never);
};

export function tableSchema<const C extends Columns>(
  tableName: string,
  columns: C,
  keys: Pick<EntitySchemaOptions<Row<C>>, 'indices' | 'foreignKeys'> = {},
) {
  return new EntitySchema<Row<C>>({
    name: tableName,
    tableName,
    columns,
    synchronize: false,
    ...keys,
  });
}
