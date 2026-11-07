import { MigrationInterface, QueryRunner } from 'typeorm';

export class Auth1794000002000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_auth_limits (
      scope_hash BINARY(32) PRIMARY KEY, attempts SMALLINT UNSIGNED NOT NULL,
      expires_at DATETIME(3) NOT NULL, INDEX(expires_at)
    ) ENGINE=InnoDB`);
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_auth_accounts (
      user_id INT PRIMARY KEY, revision BINARY(16) NOT NULL
    ) ENGINE=InnoDB`);
    await db.query(`CREATE TABLE IF NOT EXISTS hyper_core_auth_challenges (
      user_id INT NOT NULL, channel ENUM('email','phone') NOT NULL,
      id BINARY(16) NOT NULL UNIQUE, proof BINARY(32) NOT NULL,
      contact_hash BINARY(32) NOT NULL, session_hash BINARY(32) NOT NULL,
      expires_at DATETIME(3) NOT NULL, remaining SMALLINT UNSIGNED NOT NULL,
      PRIMARY KEY (user_id, channel), INDEX(expires_at)
    ) ENGINE=InnoDB`);
  }

  async down() {
    throw new Error('Authentication rollback requires a reviewed cutover');
  }
}
