-- Apply after private charter retirement, with all writers stopped and a backup.
-- Drops only shuttle_bookings.alt_phone, address and service_mode.
-- Parent bookings/payments remain; retired bookings keep their NULL trip_id.
DELIMITER //
DROP PROCEDURE IF EXISTS cleanup_booking_columns//
CREATE PROCEDURE cleanup_booking_columns()
BEGIN
  DECLARE finished INT DEFAULT 0;
  DECLARE check_name VARCHAR(64);
  DECLARE obsolete_checks CURSOR FOR
    SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings'
      AND CHECK_CLAUSE REGEXP '(^|[^[:alnum:]_])(alt_phone|address|service_mode)([^[:alnum:]_]|$)';
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET finished=1;
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_private_charter_bookings','shuttle_routes','shuttle_airports','shuttle_cities','hyper_core_location_merge_state')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Finish location migrations and private charter retirement first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Missing shuttle_bookings table';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings' AND COLUMN_NAME='service_mode') THEN
    SET @retired_with_trip=0;
    SET @check_modes='SELECT COUNT(*) INTO @retired_with_trip FROM shuttle_bookings WHERE COALESCE(service_mode,'''')<>''shuttle'' AND trip_id IS NOT NULL';
    PREPARE mode_check_stmt FROM @check_modes; EXECUTE mode_check_stmt; DEALLOCATE PREPARE mode_check_stmt;
    IF @retired_with_trip>0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retired service bookings have trip links; review them before removing service_mode';
    END IF;
  END IF;
  OPEN obsolete_checks;
  checks_loop: LOOP
    FETCH obsolete_checks INTO check_name;
    IF finished=1 THEN LEAVE checks_loop; END IF;
    SET @drop_booking_check=CONCAT('ALTER TABLE shuttle_bookings DROP CONSTRAINT `',REPLACE(check_name,'`','``'),'`');
    PREPARE drop_booking_check_stmt FROM @drop_booking_check; EXECUTE drop_booking_check_stmt; DEALLOCATE PREPARE drop_booking_check_stmt;
  END LOOP;
  CLOSE obsolete_checks;
  ALTER TABLE shuttle_bookings
    DROP COLUMN IF EXISTS alt_phone,
    DROP COLUMN IF EXISTS address,
    DROP COLUMN IF EXISTS service_mode;
END//
CALL cleanup_booking_columns()//
DROP PROCEDURE cleanup_booking_columns//
DELIMITER ;
