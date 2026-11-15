-- MariaDB migration: stop API/worker writes and take a backup before applying.
-- Supports legacy routes with only from_type/from_id/to_type/to_id.
-- Existing route FKs are discovered by metadata; the old route/date index is optional.
-- DDL commits implicitly. Re-runnable after a failure: route_id marks unfinished tables.
-- Do not use a client option that continues after SQL errors (for example --force).
DELIMITER //
DROP PROCEDURE IF EXISTS migrate_trip_locations//
CREATE PROCEDURE migrate_trip_locations()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='route_id') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_routes') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Missing routes table: restore it before migrating trip locations';
    END IF;
    SET @invalid_locations=0;
    SET @check_sql='SELECT COUNT(*) INTO @invalid_locations FROM shuttle_trips t LEFT JOIN shuttle_routes r ON r.id=t.route_id LEFT JOIN shuttle_airports a ON a.id=CASE WHEN r.from_type=''airport'' THEN r.from_id WHEN r.to_type=''airport'' THEN r.to_id END LEFT JOIN shuttle_cities c ON c.id=CASE WHEN r.from_type=''city'' THEN r.from_id WHEN r.to_type=''city'' THEN r.to_id END WHERE r.id IS NULL OR a.id IS NULL OR c.id IS NULL OR r.from_type=r.to_type';
    PREPARE check_stmt FROM @check_sql; EXECUTE check_stmt; DEALLOCATE PREPARE check_stmt;
    IF @invalid_locations > 0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Referenced route has missing or unsupported locations; repair before migrating';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='route_id') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_routes') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Missing routes table: restore it before migrating trip locations';
    END IF;
    SET @invalid_locations=0;
    SET @check_sql='SELECT COUNT(*) INTO @invalid_locations FROM shuttle_private_charter_bookings t LEFT JOIN shuttle_routes r ON r.id=t.route_id LEFT JOIN shuttle_airports a ON a.id=CASE WHEN r.from_type=''airport'' THEN r.from_id WHEN r.to_type=''airport'' THEN r.to_id END LEFT JOIN shuttle_cities c ON c.id=CASE WHEN r.from_type=''city'' THEN r.from_id WHEN r.to_type=''city'' THEN r.to_id END WHERE r.id IS NULL OR a.id IS NULL OR c.id IS NULL OR r.from_type=r.to_type';
    PREPARE check_stmt FROM @check_sql; EXECUTE check_stmt; DEALLOCATE PREPARE check_stmt;
    IF @invalid_locations > 0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Referenced route has missing or unsupported locations; repair before migrating';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='route_id') THEN
    SET @migration_sql='ALTER TABLE `shuttle_trips` ADD COLUMN IF NOT EXISTS `from_type` enum(''airport'',''city'') NULL, ADD COLUMN IF NOT EXISTS `from_id` int(11) NULL, ADD COLUMN IF NOT EXISTS `to_type` enum(''airport'',''city'') NULL, ADD COLUMN IF NOT EXISTS `to_id` int(11) NULL, ADD COLUMN IF NOT EXISTS `airport_id` int(11) GENERATED ALWAYS AS (case when `from_type` = ''airport'' and `to_type` = ''city'' then `from_id` when `from_type` = ''city'' and `to_type` = ''airport'' then `to_id` end) STORED, ADD COLUMN IF NOT EXISTS `city_id` int(11) GENERATED ALWAYS AS (case when `from_type` = ''airport'' and `to_type` = ''city'' then `to_id` when `from_type` = ''city'' and `to_type` = ''airport'' then `from_id` end) STORED, ADD COLUMN IF NOT EXISTS `direction` varchar(15) GENERATED ALWAYS AS (case when `from_type` = ''airport'' and `to_type` = ''city'' then ''airport_to_city'' when `from_type` = ''city'' and `to_type` = ''airport'' then ''city_to_airport'' end) STORED';
    PREPARE migration_stmt FROM @migration_sql; EXECUTE migration_stmt; DEALLOCATE PREPARE migration_stmt;
    SET @migration_sql='UPDATE `shuttle_trips` t JOIN shuttle_routes r ON r.id=t.route_id SET t.from_type=r.from_type,t.from_id=r.from_id,t.to_type=r.to_type,t.to_id=r.to_id, t.active=IF(t.active=1 AND r.active=1,1,0)';
    PREPARE migration_stmt FROM @migration_sql; EXECUTE migration_stmt; DEALLOCATE PREPARE migration_stmt;
    SET @route_fk_clauses=(SELECT GROUP_CONCAT(CONCAT('DROP FOREIGN KEY `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ', ') FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='route_id' AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME='shuttle_routes');
    SET @route_fk_clauses=IF(@route_fk_clauses IS NULL,'',CONCAT(@route_fk_clauses,', '));
    SET @migration_sql=CONCAT('ALTER TABLE `shuttle_trips` MODIFY COLUMN from_type enum(''airport'',''city'') NOT NULL, MODIFY COLUMN from_id int(11) NOT NULL, MODIFY COLUMN to_type enum(''airport'',''city'') NOT NULL, MODIFY COLUMN to_id int(11) NOT NULL, ',@route_fk_clauses,'DROP INDEX IF EXISTS `idx_shuttle_trips_route_date`, DROP COLUMN route_id, ADD CONSTRAINT `fk_shuttle_trips_airport` FOREIGN KEY (airport_id) REFERENCES shuttle_airports(id), ADD CONSTRAINT `fk_shuttle_trips_city` FOREIGN KEY (city_id) REFERENCES shuttle_cities(id), ADD INDEX idx_shuttle_trips_locations_date (airport_id,city_id,direction,trip_date)');
    PREPARE migration_stmt FROM @migration_sql; EXECUTE migration_stmt; DEALLOCATE PREPARE migration_stmt;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='route_id') THEN
    SET @migration_sql='ALTER TABLE `shuttle_private_charter_bookings` ADD COLUMN IF NOT EXISTS `from_type` enum(''airport'',''city'') NULL, ADD COLUMN IF NOT EXISTS `from_id` int(11) NULL, ADD COLUMN IF NOT EXISTS `to_type` enum(''airport'',''city'') NULL, ADD COLUMN IF NOT EXISTS `to_id` int(11) NULL, ADD COLUMN IF NOT EXISTS `airport_id` int(11) GENERATED ALWAYS AS (case when `from_type` = ''airport'' and `to_type` = ''city'' then `from_id` when `from_type` = ''city'' and `to_type` = ''airport'' then `to_id` end) STORED, ADD COLUMN IF NOT EXISTS `city_id` int(11) GENERATED ALWAYS AS (case when `from_type` = ''airport'' and `to_type` = ''city'' then `to_id` when `from_type` = ''city'' and `to_type` = ''airport'' then `from_id` end) STORED, ADD COLUMN IF NOT EXISTS `direction` varchar(15) GENERATED ALWAYS AS (case when `from_type` = ''airport'' and `to_type` = ''city'' then ''airport_to_city'' when `from_type` = ''city'' and `to_type` = ''airport'' then ''city_to_airport'' end) STORED';
    PREPARE migration_stmt FROM @migration_sql; EXECUTE migration_stmt; DEALLOCATE PREPARE migration_stmt;
    SET @migration_sql='UPDATE `shuttle_private_charter_bookings` t JOIN shuttle_routes r ON r.id=t.route_id SET t.from_type=r.from_type,t.from_id=r.from_id,t.to_type=r.to_type,t.to_id=r.to_id';
    PREPARE migration_stmt FROM @migration_sql; EXECUTE migration_stmt; DEALLOCATE PREPARE migration_stmt;
    SET @route_fk_clauses=(SELECT GROUP_CONCAT(CONCAT('DROP FOREIGN KEY `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ', ') FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='route_id' AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME='shuttle_routes');
    SET @route_fk_clauses=IF(@route_fk_clauses IS NULL,'',CONCAT(@route_fk_clauses,', '));
    SET @migration_sql=CONCAT('ALTER TABLE `shuttle_private_charter_bookings` MODIFY COLUMN from_type enum(''airport'',''city'') NOT NULL, MODIFY COLUMN from_id int(11) NOT NULL, MODIFY COLUMN to_type enum(''airport'',''city'') NOT NULL, MODIFY COLUMN to_id int(11) NOT NULL, ',@route_fk_clauses,'DROP COLUMN route_id, ADD CONSTRAINT `fk_shuttle_charters_airport` FOREIGN KEY (airport_id) REFERENCES shuttle_airports(id), ADD CONSTRAINT `fk_shuttle_charters_city` FOREIGN KEY (city_id) REFERENCES shuttle_cities(id)');
    PREPARE migration_stmt FROM @migration_sql; EXECUTE migration_stmt; DEALLOCATE PREPARE migration_stmt;
  END IF;
  DROP TABLE IF EXISTS shuttle_routes;
END//
CALL migrate_trip_locations()//
DROP PROCEDURE migrate_trip_locations//
DELIMITER ;
