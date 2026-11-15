-- Apply with all API/worker/legacy writers stopped and a database backup available.
-- Preserve kiosk eligibility using cities.airport_id before removing airport codes.
-- Re-runnable; do not use --force to continue after errors.
DELIMITER //
DROP PROCEDURE IF EXISTS remove_location_metadata//
CREATE PROCEDURE remove_location_metadata()
migration: BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_airports') AND EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations') THEN
    LEAVE migration;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_airports' AND COLUMN_NAME='code') THEN
    SET @kiosk_airport_count=0;
    SET @kiosk_airport_id=NULL;
    SET @lookup_sql='SELECT COUNT(*),MIN(id) INTO @kiosk_airport_count,@kiosk_airport_id FROM shuttle_airports WHERE UPPER(TRIM(code))=''YXT''';
    PREPARE location_stmt FROM @lookup_sql; EXECUTE location_stmt; DEALLOCATE PREPARE location_stmt;
    IF @kiosk_airport_count > 1 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Multiple YXT airports: resolve kiosk airport identity before removing codes';
    END IF;
    IF EXISTS (SELECT 1 FROM shuttle_cities WHERE LOWER(TRIM(name)) IN ('kitimat','prince rupert') AND airport_id IS NOT NULL AND (@kiosk_airport_id IS NULL OR airport_id<>@kiosk_airport_id)) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Kiosk city airport association conflicts with YXT; review before removing codes';
    END IF;
    IF @kiosk_airport_id IS NOT NULL THEN
      UPDATE shuttle_cities SET airport_id=@kiosk_airport_id WHERE LOWER(TRIM(name)) IN ('kitimat','prince rupert') AND airport_id IS NULL;
    END IF;
    ALTER TABLE shuttle_airports DROP COLUMN code;
  END IF;
  ALTER TABLE shuttle_airports DROP COLUMN IF EXISTS region_name;
  ALTER TABLE shuttle_cities DROP COLUMN IF EXISTS region_name;
END//
CALL remove_location_metadata()//
DROP PROCEDURE remove_location_metadata//
DELIMITER ;
