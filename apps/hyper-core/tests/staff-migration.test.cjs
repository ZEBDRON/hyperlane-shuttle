// Set STAFF_MIGRATION_TEST_SOCKET to a dedicated test MariaDB server's Unix socket.
// This test never reads application .env files. It creates and drops only its own random database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const mysql = require('mysql2/promise');
const { hashSync, compare } = require('bcryptjs');
const { migrateStaff } = require('../scripts/migrate-staff-accounts.cjs');
const socketPath = process.env.STAFF_MIGRATION_TEST_SOCKET;

test('full staff migration preserves credentials, references and IDs and resumes after interrupted DDL', { skip: !socketPath }, async () => {
  const connection = await mysql.createConnection({ socketPath, user: process.env.STAFF_MIGRATION_TEST_USER || 'root', password: process.env.STAFF_MIGRATION_TEST_PASSWORD || '', dateStrings: true });
  const name = 'hyperlane_staff_test_' + randomBytes(8).toString('hex');
  let created = false;
  try {
    await connection.query('CREATE DATABASE `' + name + '`'); created = true;
    await connection.query('USE `' + name + '`');
    const db = { query: async (...args) => (await connection.query(...args))[0], beginTransaction: () => connection.beginTransaction(), commit: () => connection.commit(), rollback: () => connection.rollback() };
    for (const sql of readFileSync(join(__dirname, 'fixtures/staff-legacy.sql'), 'utf8').split(';').map(value => value.trim()).filter(Boolean)) await db.query(sql);
    await db.query("SET SESSION time_zone='+00:00'");
    const passwordHash = hashSync('migration-test-password', 4).replace(/^\$2b\$/, '$2y$');
    const roles = ['customer','driver','super_admin','hotel','corporate','read_only','dispatcher','airport_admin'];
    for (let index = 0; index < roles.length; index++) await db.query('INSERT INTO shuttle_users (id,role,account_type,full_name,email,phone,password_hash,is_active,email_verified,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [index + 1, roles[index], index === 2 ? 'admin' : 'individual', 'Account ' + (index + 1), `account${index + 1}@example.com`, '+16045550100', passwordHash, index === 1 ? 0 : 1, 1, '2026-01-01 12:00:00', '2026-01-02 12:00:00']);
    await db.query("INSERT INTO shuttle_users (id,full_name,email,password_hash) VALUES (50,'Deleted Account','deleted@example.com','!unset')");
    await db.query('DELETE FROM shuttle_users WHERE id=50');
    await db.query('INSERT INTO shuttle_trips VALUES (1,2)');
    await db.query('INSERT INTO shuttle_bookings VALUES (1,3)');
    await db.query('INSERT INTO shuttle_messages VALUES (1,3)');
    await db.query('UPDATE shuttle_trips SET driver_id=3 WHERE id=1');
    await assert.rejects(migrateStaff(db, { apply: true }), /non-driver assignments/);
    await db.query('UPDATE shuttle_trips SET driver_id=2 WHERE id=1');
    const check = await migrateStaff(db);
    assert.equal(check.changed, false);
    assert.equal((await db.query('SELECT COUNT(*) AS total FROM shuttle_users'))[0].total, 8);
    let interrupted = false;
    const interruptedDb = { ...db, query: async (sql, args) => {
      if (!interrupted && sql.includes('DROP FOREIGN KEY')) { interrupted = true; throw new Error('Simulated interruption'); }
      return db.query(sql, args);
    } };
    await assert.rejects(migrateStaff(interruptedDb, { apply: true }), /Simulated interruption/);
    assert.equal((await db.query('SELECT COUNT(*) AS total FROM shuttle_users'))[0].total, 8, 'Original staff rows remain before FK migration finishes');
    const result = await migrateStaff(db, { apply: true });
    assert.deepEqual(result.counts, { user: 3, driver: 1, admin: 4 });
    const [driver] = await db.query('SELECT * FROM shuttle_drivers WHERE id=2');
    assert.equal(driver.password_hash, passwordHash); assert(await compare('migration-test-password', driver.password_hash)); assert.equal(driver.is_active, 0);
    assert.equal(driver.created_at, '2026-01-01 12:00:00'); assert.equal(driver.updated_at, '2026-01-02 12:00:00');
    assert.equal((await db.query('SELECT user_id FROM shuttle_bookings'))[0].user_id, 3);
    assert.equal((await db.query('SELECT sent_by_user_id FROM shuttle_messages'))[0].sent_by_user_id, 3);
    assert.equal((await db.query('SELECT driver_id FROM shuttle_trips'))[0].driver_id, 2);
    const fks = await db.query('SELECT TABLE_NAME,REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE CONSTRAINT_SCHEMA=? AND REFERENCED_TABLE_NAME IS NOT NULL', [name]);
    assert(fks.some(row => row.TABLE_NAME === 'shuttle_trips' && row.REFERENCED_TABLE_NAME === 'shuttle_drivers'));
    assert(fks.some(row => row.TABLE_NAME === 'shuttle_bookings' && row.REFERENCED_TABLE_NAME === 'shuttle_account_identities'));
    assert.equal((await migrateStaff(db, { apply: true })).changed, false);
    const allocation = await db.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES ('new@example.com','user')");
    assert(allocation.insertId >= 51);
    await db.query("INSERT INTO shuttle_users (id,full_name,email,password_hash) VALUES (?,'New Customer','new@example.com','!unset')", [allocation.insertId]);
    await assert.rejects(db.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES ('account3@example.com','driver')"));
    await assert.rejects(db.query("INSERT INTO shuttle_drivers (id,full_name,email,password_hash) VALUES (?,'Invalid Driver','new@example.com','!unset')", [allocation.insertId]));
  } finally {
    if (created) await connection.query('DROP DATABASE `' + name + '`');
    await connection.end();
  }
});
