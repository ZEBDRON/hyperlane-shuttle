import { DataSource } from 'typeorm';

/** Bootstrap fresh databases only. Existing installations require explicit migrations. */
export async function initializeSchema(source: DataSource, schema: string): Promise<void> {
  const tables = [...schema.matchAll(/CREATE TABLE `([^`]+)`/g)].map(match => match[1]);
  if (!tables.length) throw new Error('The Hyper Core baseline schema contains no tables');
  const runner = source.createQueryRunner();
  let locked = false;
  try {
    await runner.connect();
    // Named locks belong to a connection: keep every check and DDL on this runner.
    const [{ acquired }] = await runner.query("SELECT GET_LOCK(CONCAT('hypercore:',LEFT(SHA2(DATABASE(),256),50)),60) AS acquired");
    if (Number(acquired) !== 1) throw new Error('Could not acquire the Hyper Core schema initialization lock');
    locked = true;
    const existing: { name: string }[] = await runner.query(
      'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()',
    );
    if (existing.length) {
      const names = new Set(existing.map(row => row.name));
      const missing = tables.filter(name => !names.has(name));
      if (missing.length) throw new Error(`Database is not empty and is missing Hyper Core tables: ${missing.join(', ')}. Select an empty database for a fresh install, or apply explicit migrations to this database.`);
      return;
    }
    // This baseline contains plain DDL only, with no stored routines or delimiters.
    const statements = schema.replace(/^\s*--.*$/gm, '').split(';').map(sql => sql.trim()).filter(Boolean);
    for (const statement of statements) await runner.query(statement);
  } finally {
    try {
      if (locked) await runner.query("SELECT RELEASE_LOCK(CONCAT('hypercore:',LEFT(SHA2(DATABASE(),256),50)))");
    } finally { await runner.release(); }
  }
}
