import { MigrationInterface, QueryRunner } from 'typeorm';
/** Additive infrastructure only; legacy shuttle tables are deliberately untouched. */
export class Infrastructure1794000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE IF NOT EXISTS hyper_core_sessions (session_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY, expires INT UNSIGNED NOT NULL, data MEDIUMTEXT, INDEX(expires)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await q.query(`CREATE TABLE IF NOT EXISTS hyper_core_commands (scope VARCHAR(100) COLLATE utf8mb4_bin NOT NULL, command_key VARCHAR(128) COLLATE utf8mb4_bin NOT NULL, request_hash CHAR(64) NOT NULL, response JSON NULL, created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY(scope, command_key)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await q.query(`CREATE TABLE IF NOT EXISTS hyper_core_outbox (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, topic VARCHAR(100) NOT NULL, dedupe_key VARCHAR(191) COLLATE utf8mb4_bin NOT NULL UNIQUE, payload JSON NOT NULL, attempts INT NOT NULL DEFAULT 0, available_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), lease_until DATETIME(3) NULL, lease_owner CHAR(36) NULL, completed_at DATETIME(3) NULL, failed_at DATETIME(3) NULL, INDEX dispatch_ready(completed_at, failed_at, available_at, lease_until)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }
  async down() { throw new Error('Infrastructure rollback requires an explicit data retention review'); }
}
