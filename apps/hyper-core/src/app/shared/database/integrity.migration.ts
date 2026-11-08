import { MigrationInterface, QueryRunner } from 'typeorm';

const serviceMode = "((service_mode='shuttle' AND trip_id IS NOT NULL) OR (service_mode='private_charter' AND trip_id IS NULL))";

export class Integrity1794000007000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await this.requireClean(db, 'bookings have invalid service mode or trip assignment',
      `SELECT id FROM shuttle_bookings WHERE NOT ${serviceMode}`);
    await this.requireClean(db, 'booking addresses belong to another account',
      `SELECT DISTINCT b.id FROM shuttle_bookings b
       LEFT JOIN shuttle_pickup_points pp ON pp.id=b.pickup_point_id
       LEFT JOIN shuttle_pickup_points dp ON dp.id=b.dropoff_point_id
       JOIN shuttle_user_addresses a ON a.id IN (
         b.pickup_address_id,b.dropoff_address_id,pp.user_address_id,dp.user_address_id)
       WHERE a.user_id<>b.user_id`);
    await this.requireClean(db, 'charter extensions do not match a charter booking',
      `SELECT c.id FROM shuttle_private_charter_bookings c
       LEFT JOIN shuttle_bookings b ON b.booking_number=c.booking_number
       WHERE b.id IS NULL OR b.service_mode<>'private_charter'`);
    await this.requireClean(db, 'charter bookings are missing their extension',
      `SELECT b.id FROM shuttle_bookings b
       LEFT JOIN shuttle_private_charter_bookings c ON c.booking_number=b.booking_number
       WHERE b.service_mode='private_charter' AND c.id IS NULL`);

    const [charterId] = await db.query(`SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='booking_id'`);
    if (charterId) await this.requireClean(db, 'charter booking IDs disagree with their legacy reference',
      `SELECT c.id FROM shuttle_private_charter_bookings c
       JOIN shuttle_bookings b ON b.booking_number=c.booking_number
       WHERE c.booking_id IS NOT NULL AND c.booking_id<>b.id`);

    for (const [column, parent, suffix] of [
      ['user_id', 'shuttle_users', 'user'], ['trip_id', 'shuttle_trips', 'trip'],
    ]) {
      const keys = await db.query(`
        SELECT k.CONSTRAINT_NAME AS name,k.REFERENCED_TABLE_NAME AS parent,k.REFERENCED_COLUMN_NAME AS parentColumn,
          r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule
        FROM information_schema.KEY_COLUMN_USAGE k
        JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA
          AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
        WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='shuttle_bookings' AND k.COLUMN_NAME=?`, [column]);
      if (keys.length !== 1 || keys[0].parent !== parent || keys[0].parentColumn !== 'id' ||
          !['RESTRICT','NO ACTION'].includes(keys[0].updateRule)) throw new Error(`Phase 9: unexpected booking ${suffix} constraint`);
      const key = keys[0];
      if (['RESTRICT','NO ACTION'].includes(key.deleteRule)) continue;
      if (key.name !== 'fk_shuttle_bookings_' + suffix || key.deleteRule !== 'CASCADE') {
        throw new Error(`Phase 9: unexpected booking ${suffix} delete rule`);
      }
      await db.query(`ALTER TABLE shuttle_bookings DROP FOREIGN KEY fk_shuttle_bookings_${suffix},
        ADD CONSTRAINT fk_shuttle_booking_history_${suffix} FOREIGN KEY (${column})
        REFERENCES ${parent}(id) ON DELETE RESTRICT ON UPDATE RESTRICT`);
    }

    const [check] = await db.query(`SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings' AND CONSTRAINT_NAME='chk_shuttle_booking_service_trip'`);
    if (!check) await db.query(`ALTER TABLE shuttle_bookings ADD CONSTRAINT chk_shuttle_booking_service_trip CHECK ${serviceMode}`);

    const [index] = await db.query(`SELECT 1 FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      GROUP BY INDEX_NAME HAVING MAX(CASE WHEN SEQ_IN_INDEX=1 THEN COLUMN_NAME END)='trip_date'
      AND MAX(CASE WHEN SEQ_IN_INDEX=2 THEN COLUMN_NAME END)='departure_time' LIMIT 1`);
    if (!index) await db.query('ALTER TABLE shuttle_trips ADD INDEX idx_shuttle_trips_reminder_departure (trip_date,departure_time)');
  }

  private async requireClean(db: QueryRunner, issue: string, sql: string) {
    const [row] = await db.query(`SELECT COUNT(*) AS affected FROM (${sql}) integrity_findings`);
    if (Number(row.affected)) throw new Error(`Phase 9: ${row.affected} ${issue}`);
  }

  async down() {
    throw new Error('Retain booking history and use an approved forward repair');
  }
}
