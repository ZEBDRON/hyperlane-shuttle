import { MigrationInterface, QueryRunner } from 'typeorm';

export class Bookings1794000003000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const side of ['pickup', 'dropoff']) {
      await this.clean(db, `conflicting ${side} address links`, `
        SELECT b.id FROM shuttle_bookings b
        LEFT JOIN shuttle_pickup_points p ON p.id=b.${side}_point_id
        LEFT JOIN shuttle_user_addresses a ON a.id=COALESCE(b.${side}_address_id,p.user_address_id)
        WHERE b.service_mode='shuttle' AND (
          (b.${side}_address_id IS NOT NULL AND p.id IS NOT NULL AND NOT (b.${side}_address_id <=> p.user_address_id))
          OR (COALESCE(b.${side}_address_id,p.user_address_id) IS NOT NULL AND (a.id IS NULL OR a.user_id<>b.user_id))
        )`);
    }
    await this.clean(db, 'invalid passenger counts', `
      SELECT id FROM shuttle_bookings WHERE passenger_adult<0 OR passenger_child<0 OR passenger_infant<0
        OR passenger_adult+passenger_child+passenger_infant NOT BETWEEN 1 AND 2147483647`);
    await this.clean(db, 'duplicate or orphan charter extensions', `
      SELECT c.booking_number FROM shuttle_private_charter_bookings c
      LEFT JOIN shuttle_bookings b ON b.booking_number=c.booking_number AND b.service_mode='private_charter'
      GROUP BY c.booking_number HAVING COUNT(*)<>1 OR COUNT(b.id)<>1`);
    await this.clean(db, 'charter bookings without an extension', `
      SELECT b.id FROM shuttle_bookings b LEFT JOIN shuttle_private_charter_bookings c ON c.booking_number=b.booking_number
      WHERE b.service_mode='private_charter' AND c.id IS NULL`);

    if (!await this.column(db, 'shuttle_bookings', 'hyper_core_revision')) {
      await db.query('ALTER TABLE shuttle_bookings ADD COLUMN hyper_core_revision INT UNSIGNED NOT NULL DEFAULT 0');
    }
    if (!await this.column(db, 'shuttle_private_charter_bookings', 'booking_id')) {
      await db.query(`ALTER TABLE shuttle_private_charter_bookings ADD COLUMN booking_id INT NULL,
        ADD UNIQUE KEY uq_shuttle_charter_booking_id (booking_id),
        ADD CONSTRAINT fk_shuttle_charter_booking_id FOREIGN KEY (booking_id) REFERENCES shuttle_bookings(id) ON DELETE CASCADE`);
    }
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_booking_audit (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, booking_id INT NULL, actor_id INT NULL,
      action VARCHAR(32) NOT NULL, details JSON NOT NULL, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      INDEX(booking_id)
    ) ENGINE=InnoDB`);
    await db.startTransaction();
    try {
      await this.clean(db, 'conflicting charter booking IDs', `
        SELECT c.id FROM shuttle_private_charter_bookings c JOIN shuttle_bookings b ON b.booking_number=c.booking_number
        WHERE c.booking_id IS NOT NULL AND c.booking_id<>b.id`);
      for (const side of ['pickup', 'dropoff']) {
        await db.query(`UPDATE shuttle_bookings b JOIN shuttle_pickup_points p ON p.id=b.${side}_point_id
          SET b.${side}_address_id=p.user_address_id,b.updated_at=b.updated_at
          WHERE b.service_mode='shuttle' AND b.${side}_address_id IS NULL AND p.user_address_id IS NOT NULL`);
      }
      await db.query(`INSERT INTO hyper_core_booking_audit (booking_id,action,details)
        SELECT id,'seat_total_backfill',JSON_OBJECT('old',passenger_total,'new',passenger_adult+passenger_child+passenger_infant)
        FROM shuttle_bookings WHERE passenger_total<>passenger_adult+passenger_child+passenger_infant`);
      await db.query(`UPDATE shuttle_bookings SET passenger_total=passenger_adult+passenger_child+passenger_infant,updated_at=updated_at
        WHERE passenger_total<>passenger_adult+passenger_child+passenger_infant`);
      await db.query("UPDATE shuttle_booking_passengers SET checkin_status='pending' WHERE CAST(checkin_status AS CHAR)='pending_payment'");
      await db.query(`UPDATE shuttle_private_charter_bookings c JOIN shuttle_bookings b ON b.booking_number=c.booking_number
        SET c.booking_id=b.id WHERE c.booking_id IS NULL`);
      const counts = `LEFT JOIN (
        SELECT promo_code,COUNT(*) AS used FROM shuttle_bookings
        WHERE discount_amount>0 AND promo_code IS NOT NULL AND status NOT IN ('cancelled','rejected') GROUP BY promo_code
      ) counts ON counts.promo_code=p.code`;
      await db.query(`INSERT INTO hyper_core_booking_audit (action,details)
        SELECT 'promo_reconciliation',JSON_OBJECT('promoId',p.id,'old',p.used_count,'new',COALESCE(counts.used,0))
        FROM shuttle_promo_codes p ${counts} WHERE p.used_count<>COALESCE(counts.used,0)`);
      await db.query(`UPDATE shuttle_promo_codes p ${counts} SET p.used_count=COALESCE(counts.used,0)
        WHERE p.used_count<>COALESCE(counts.used,0)`);
      await db.commitTransaction();
    } catch (error) {
      await db.rollbackTransaction();
      throw error;
    }
  }

  private async column(db: QueryRunner, table: string, column: string) {
    const [row] = await db.query(`SELECT 1 FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?`, [table, column]);
    return !!row;
  }

  private async clean(db: QueryRunner, message: string, sql: string) {
    const [row] = await db.query(`SELECT COUNT(*) AS n FROM (${sql}) conflicts`);
    if (Number(row.n)) throw new Error(`Phases 5–6: ${row.n} ${message}`);
  }

  async down() {
    throw new Error('Restore the reviewed booking baseline or apply a forward repair');
  }
}

/** Run only after every legacy charter writer has switched to booking_id. */
export class CharterPrimary1794000004000 implements MigrationInterface {
  async up(db: QueryRunner) {
    const [bad] = await db.query(`
      SELECT COUNT(*) AS n FROM shuttle_private_charter_bookings c
      LEFT JOIN shuttle_bookings b ON b.id=c.booking_id AND b.booking_number=c.booking_number
      WHERE b.id IS NULL OR b.service_mode<>'private_charter'`);
    if (Number(bad.n)) throw new Error(`Phases 5–6: ${bad.n} charters must be reconciled before switching the primary key`);
    const [primary] = await db.query(`SELECT COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND CONSTRAINT_NAME='PRIMARY'`);
    if (primary?.COLUMN_NAME === 'booking_id') return;
    await db.query(`ALTER TABLE shuttle_private_charter_bookings
      DROP FOREIGN KEY fk_shuttle_charter_booking_id,
      ADD UNIQUE KEY uq_shuttle_charter_legacy_id (id),
      DROP PRIMARY KEY,
      MODIFY booking_id INT NOT NULL,
      ADD PRIMARY KEY (booking_id),
      DROP KEY uq_shuttle_charter_booking_id,
      ADD CONSTRAINT fk_shuttle_charter_primary_booking FOREIGN KEY (booking_id) REFERENCES shuttle_bookings(id) ON DELETE CASCADE`);
  }

  async down() {
    throw new Error('Restore the reviewed charter baseline or apply a forward repair');
  }
}
