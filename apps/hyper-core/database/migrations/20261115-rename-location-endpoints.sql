-- Apply after 20261115-merge-locations.sql with API/worker/legacy writers stopped.
-- Column renames preserve IDs, indexes, foreign keys and generated projections.
-- Each table is changed atomically; this migration can be re-run after interruption.
DELIMITER //
DROP PROCEDURE IF EXISTS rename_location_endpoints//
CREATE PROCEDURE rename_location_endpoints()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Apply merge-locations migration before renaming endpoints';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='from_id') THEN
    ALTER TABLE shuttle_trips RENAME COLUMN from_id TO from_location_id, RENAME COLUMN to_id TO to_location_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='from_id') THEN
    ALTER TABLE shuttle_private_charter_bookings RENAME COLUMN from_id TO from_location_id, RENAME COLUMN to_id TO to_location_id;
  END IF;
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_location_id','to_location_id'))<>2
    OR (EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings') AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME IN ('from_location_id','to_location_id'))<>2) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incomplete endpoint schema: expected both location IDs on trips and charters';
  END IF;
END//
CALL rename_location_endpoints()//
DROP PROCEDURE rename_location_endpoints//
DELIMITER ;
