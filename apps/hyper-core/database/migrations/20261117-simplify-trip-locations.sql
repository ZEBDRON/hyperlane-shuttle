-- Back up the database and stop API/worker/legacy writers before applying.
-- Requires the completed location merge and renamed endpoint IDs.
-- No trip IDs, endpoint IDs or booking links are changed. Safe to re-run.
DELIMITER //
DROP PROCEDURE IF EXISTS simplify_trip_locations//
CREATE PROCEDURE simplify_trip_locations()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_routes','shuttle_airports','shuttle_cities','hyper_core_location_merge_state')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Complete the location merge before simplifying trip endpoints';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations') OR
    (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_location_id','to_location_id'))<>2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unified locations and renamed trip endpoint columns are required';
  END IF;
  IF EXISTS (SELECT 1 FROM shuttle_trips t
    LEFT JOIN shuttle_locations f ON f.id=t.from_location_id
    LEFT JOIN shuttle_locations d ON d.id=t.to_location_id
    WHERE f.id IS NULL OR d.id IS NULL OR f.type=d.type OR t.from_location_id=t.to_location_id
      OR f.type NOT IN ('airport','city') OR d.type NOT IN ('airport','city')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip endpoints must reference a distinct airport and city; repair invalid trips first';
  END IF;
  SET @trip_drop_fks=(SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP FOREIGN KEY `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ', ')
    FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      AND REFERENCED_TABLE_NAME IS NOT NULL AND COLUMN_NAME IN ('from_type','to_type','city_id','airport_id','direction'));
  SET @trip_drop_indexes=(SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP INDEX `',REPLACE(INDEX_NAME,'`','``'),'`') SEPARATOR ', ')
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      AND INDEX_NAME NOT IN ('PRIMARY','idx_shuttle_trips_locations_date')
      AND COLUMN_NAME IN ('from_type','to_type','city_id','airport_id','direction'));
  SET @trip_drop_checks=(SELECT GROUP_CONCAT(CONCAT('DROP CONSTRAINT `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ', ')
    FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips'
      AND (CONSTRAINT_NAME='chk_shuttle_trip_endpoints' OR CHECK_CLAUSE REGEXP '(^|[^[:alnum:]_])(from_type|to_type|city_id|airport_id|direction)([^[:alnum:]_]|$)'));
  SET @trip_add_from_fk=IF(EXISTS (SELECT 1 FROM (
    SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND REFERENCED_TABLE_NAME IS NOT NULL
    GROUP BY CONSTRAINT_NAME HAVING COUNT(*)=1 AND MIN(COLUMN_NAME)='from_location_id'
      AND MIN(REFERENCED_TABLE_SCHEMA)=DATABASE() AND MIN(REFERENCED_TABLE_NAME)='shuttle_locations' AND MIN(REFERENCED_COLUMN_NAME)='id'
    ) existing_endpoint_fk),NULL,CONCAT('ADD ',
      IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='fk_shuttle_trips_from_location'),'',
      'CONSTRAINT fk_shuttle_trips_from_location '),'FOREIGN KEY (from_location_id) REFERENCES shuttle_locations(id)'));
  SET @trip_add_to_fk=IF(EXISTS (SELECT 1 FROM (
    SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND REFERENCED_TABLE_NAME IS NOT NULL
    GROUP BY CONSTRAINT_NAME HAVING COUNT(*)=1 AND MIN(COLUMN_NAME)='to_location_id'
      AND MIN(REFERENCED_TABLE_SCHEMA)=DATABASE() AND MIN(REFERENCED_TABLE_NAME)='shuttle_locations' AND MIN(REFERENCED_COLUMN_NAME)='id'
    ) existing_endpoint_fk),NULL,CONCAT('ADD ',
      IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='fk_shuttle_trips_to_location'),'',
      'CONSTRAINT fk_shuttle_trips_to_location '),'FOREIGN KEY (to_location_id) REFERENCES shuttle_locations(id)'));
  SET @simplify_trip_sql=CONCAT('ALTER TABLE shuttle_trips ',CONCAT_WS(', ',
    @trip_drop_fks,@trip_drop_indexes,@trip_drop_checks,
    'DROP INDEX IF EXISTS idx_shuttle_trips_locations_date',
    'DROP COLUMN IF EXISTS city_id','DROP COLUMN IF EXISTS airport_id','DROP COLUMN IF EXISTS direction',
    'DROP COLUMN IF EXISTS from_type','DROP COLUMN IF EXISTS to_type',
    'ADD INDEX idx_shuttle_trips_locations_date (from_location_id,to_location_id,trip_date)',
    @trip_add_from_fk,
    @trip_add_to_fk,
    'ADD CONSTRAINT chk_shuttle_trip_endpoints CHECK (from_location_id<>to_location_id)'));
  PREPARE simplify_trip_stmt FROM @simplify_trip_sql; EXECUTE simplify_trip_stmt; DEALLOCATE PREPARE simplify_trip_stmt;
END//
CALL simplify_trip_locations()//
DROP PROCEDURE simplify_trip_locations//
DELIMITER ;
