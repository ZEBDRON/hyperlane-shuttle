-- Back up the database and stop writers before deploying the updated API/worker.
-- Booking is permitted until departure, subject to status, vehicle and capacity checks.
-- Only the per-trip cutoff setting and its dependent checks/indexes are removed.
DELIMITER //
DROP PROCEDURE IF EXISTS remove_trip_booking_cutoff//
CREATE PROCEDURE remove_trip_booking_cutoff()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Missing shuttle_trips table';
  END IF;
  SET @cutoff_checks=(SELECT GROUP_CONCAT(CONCAT('DROP CONSTRAINT `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ', ')
    FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      AND CHECK_CLAUSE REGEXP '(^|[^[:alnum:]_])booking_cutoff_minutes([^[:alnum:]_]|$)');
  SET @cutoff_indexes=(SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP INDEX `',REPLACE(INDEX_NAME,'`','``'),'`') SEPARATOR ', ')
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      AND COLUMN_NAME='booking_cutoff_minutes' AND INDEX_NAME<>'PRIMARY');
  SET @remove_cutoff_sql=CONCAT('ALTER TABLE shuttle_trips ',CONCAT_WS(', ',@cutoff_checks,@cutoff_indexes,
    'DROP COLUMN IF EXISTS booking_cutoff_minutes'));
  PREPARE remove_cutoff_stmt FROM @remove_cutoff_sql; EXECUTE remove_cutoff_stmt; DEALLOCATE PREPARE remove_cutoff_stmt;
END//
CALL remove_trip_booking_cutoff()//
DROP PROCEDURE remove_trip_booking_cutoff//
DELIMITER ;
