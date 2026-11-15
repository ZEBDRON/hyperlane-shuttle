-- Apply LAST, after completing the location merge and endpoint rename.
-- Back up first; stop API/worker/legacy writers. This deletes charter detail data.
-- Parent bookings, passenger records and payment history are retained.
DELIMITER //
DROP PROCEDURE IF EXISTS remove_private_charters//
CREATE PROCEDURE remove_private_charters()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_routes','shuttle_airports','shuttle_cities','hyper_core_location_merge_state')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Finish location migrations before removing private charter details';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations') OR
    (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_location_id','to_location_id'))<>2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Complete unified locations and endpoint rename first';
  END IF;
  DROP TABLE IF EXISTS shuttle_private_charter_bookings;
END//
CALL remove_private_charters()//
DROP PROCEDURE remove_private_charters//
DELIMITER ;
