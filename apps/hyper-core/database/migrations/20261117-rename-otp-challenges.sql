-- Stop API/worker writers and back up the database before deploying the rename.
-- RENAME TABLE preserves all pending OTP rows, hashes, expiries and indexes.
DELIMITER //
DROP PROCEDURE IF EXISTS rename_otp_challenges//
CREATE PROCEDURE rename_otp_challenges()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_auth_challenges') THEN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_otp_challenges') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Both OTP tables exist; review pending challenges before renaming';
    END IF;
    RENAME TABLE hyper_core_auth_challenges TO hyper_core_otp_challenges;
  ELSEIF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_otp_challenges') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Neither old nor new OTP challenge table exists; initialize the auth schema first';
  END IF;
END//
CALL rename_otp_challenges()//
DROP PROCEDURE rename_otp_challenges//
DELIMITER ;
