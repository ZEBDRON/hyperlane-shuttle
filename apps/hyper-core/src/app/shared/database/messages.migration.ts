import { MigrationInterface, QueryRunner } from 'typeorm';

export class Messages1794000006000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // Append the value to preserve existing ENUM ordinals.
    await db.query("ALTER TABLE shuttle_messages MODIFY channel ENUM('email','sms','both','whatsapp') NOT NULL DEFAULT 'both'");
  }

  async down() {
    throw new Error('Message history must be retained');
  }
}
