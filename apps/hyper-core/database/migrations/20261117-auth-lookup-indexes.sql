-- Stop API/worker writers and back up before applying. Safe to re-run.
-- Handles the historical OTP table name while preserving pending challenges.
DELIMITER //
DROP PROCEDURE IF EXISTS index_auth_lookups//
CREATE PROCEDURE index_auth_lookups()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_users') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='shuttle_users is missing; select the application database and initialize its schema first';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_auth_challenges') THEN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_otp_challenges') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Both OTP tables exist; review pending challenges before renaming';
    END IF;
    RENAME TABLE hyper_core_auth_challenges TO hyper_core_otp_challenges;
  ELSEIF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_otp_challenges') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Neither old nor new OTP challenge table exists; initialize the auth schema first';
  END IF;

  -- Generated values backfill existing contacts and follow future phone edits.
  ALTER TABLE shuttle_users
    ADD COLUMN IF NOT EXISTS phone_lookup varchar(50)
      GENERATED ALWAYS AS (REGEXP_REPLACE(COALESCE(NULLIF(TRIM(phone),''),alt_phone,''), '[^0-9]', '')) STORED,
    ADD INDEX IF NOT EXISTS idx_shuttle_users_phone_lookup (phone_lookup);

  -- Nonunique: one browser session may have multiple pending challenges.
  ALTER TABLE hyper_core_otp_challenges
    ADD INDEX IF NOT EXISTS idx_otp_challenges_session_hash (session_hash);
END//
CALL index_auth_lookups()//
DROP PROCEDURE index_auth_lookups//
DELIMITER ;
