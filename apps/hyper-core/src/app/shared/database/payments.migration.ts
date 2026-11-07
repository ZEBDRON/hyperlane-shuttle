import { MigrationInterface, QueryRunner } from 'typeorm';

export class Payments1794000005000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_card_attempts (
      payment_id INT PRIMARY KEY, booking_id INT NOT NULL, token CHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      channel ENUM('public','kiosk') NOT NULL, expires_at INT UNSIGNED NOT NULL, creation_started TINYINT NOT NULL DEFAULT 0,
      session_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
      intent_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
      FOREIGN KEY (payment_id) REFERENCES shuttle_payments(id) ON DELETE CASCADE,
      INDEX(booking_id)
    ) ENGINE=InnoDB`);
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_stripe_events (
      id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
      event_type VARCHAR(100) NOT NULL, state ENUM('received','processed','ignored') NOT NULL DEFAULT 'received',
      received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), processed_at DATETIME(3) NULL
    ) ENGINE=InnoDB`);
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_kiosk_checkout (
      session_hash BINARY(32) PRIMARY KEY, booking_id INT NULL,
      expires_at DATETIME(3) NOT NULL, INDEX(expires_at),
      FOREIGN KEY (booking_id) REFERENCES shuttle_bookings(id) ON DELETE SET NULL
    ) ENGINE=InnoDB`);
  }

  async down() {
    throw new Error('Payment evidence must be retained');
  }
}
