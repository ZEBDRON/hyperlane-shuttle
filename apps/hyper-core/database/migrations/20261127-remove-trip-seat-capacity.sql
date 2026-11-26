-- Stop the API and worker; deploy the matching API and apps together.
-- Trip IDs, vehicle assignments and booking history are retained.
DELIMITER //
DROP PROCEDURE IF EXISTS remove_trip_seat_capacity//
CREATE PROCEDURE remove_trip_seat_capacity()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      AND CONSTRAINT_NAME='chk_shuttle_trip_capacity' AND CONSTRAINT_TYPE='CHECK') THEN
    ALTER TABLE shuttle_trips DROP CONSTRAINT chk_shuttle_trip_capacity;
  END IF;
  ALTER TABLE shuttle_trips DROP COLUMN IF EXISTS seat_capacity;
END//
CALL remove_trip_seat_capacity()//
DROP PROCEDURE remove_trip_seat_capacity//
DELIMITER ;
