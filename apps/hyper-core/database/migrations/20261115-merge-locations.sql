-- Run after 20261115-trip-locations.sql and 20261115-location-fields.sql.
-- Back up first. Stop ALL writers (API, worker and legacy PHP) until completion.
-- DDL commits implicitly. A temporary state table makes retries safe after interruption.
-- Do not remove that state table or run with --force after an error.
DELIMITER //
DROP PROCEDURE IF EXISTS merge_shuttle_locations//
CREATE PROCEDURE merge_shuttle_locations()
merge_locations: BEGIN
  DECLARE finished INT DEFAULT 0;
  DECLARE old_table VARCHAR(64);
  DECLARE old_fk VARCHAR(64);
  DECLARE city_offset BIGINT DEFAULT 0;
  DECLARE remapped INT DEFAULT 0;
  DECLARE trip_from_column VARCHAR(64);
  DECLARE trip_to_column VARCHAR(64);
  DECLARE charter_from_column VARCHAR(64);
  DECLARE charter_to_column VARCHAR(64);
  DECLARE old_fks CURSOR FOR SELECT TABLE_NAME,CONSTRAINT_NAME
    FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IN ('shuttle_airports','shuttle_cities');
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET finished=1;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_airports','shuttle_cities')) THEN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations') THEN
      DROP TABLE IF EXISTS hyper_core_location_merge_state;
      LEAVE merge_locations;
    END IF;
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Missing source location tables';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_routes')
    OR EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_airports' AND COLUMN_NAME IN ('code','region_name')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Apply trip-locations and location-fields migrations first';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IN ('shuttle_airports','shuttle_cities') AND TABLE_NAME NOT IN ('shuttle_cities','shuttle_trips','shuttle_pickup_points','shuttle_private_charter_bookings')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unexpected location references: extend migration before proceeding';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations') AND NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_location_merge_state') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unified locations already exist without migration state; review before merging';
  END IF;
  CREATE TABLE IF NOT EXISTS hyper_core_location_merge_state (
    id INT PRIMARY KEY, airport_offset BIGINT NOT NULL, remapped TINYINT NOT NULL DEFAULT 0
  ) ENGINE=InnoDB;
  IF NOT EXISTS (SELECT 1 FROM hyper_core_location_merge_state WHERE id=1) THEN
    SET @source_offset=0;
    SET @offset_sql='SELECT COALESCE(MAX(id),0) INTO @source_offset FROM shuttle_airports';
    PREPARE offset_stmt FROM @offset_sql; EXECUTE offset_stmt; DEALLOCATE PREPARE offset_stmt;
    INSERT INTO hyper_core_location_merge_state VALUES(1,@source_offset,0);
  END IF;
  SELECT airport_offset,hyper_core_location_merge_state.remapped INTO city_offset,remapped FROM hyper_core_location_merge_state WHERE id=1;
  -- A prior endpoint-rename migration may have run after a partial merge.
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_id','from_location_id'))<>1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Expected one from endpoint column on shuttle_trips';
  END IF;
  SET trip_from_column=(SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_id','from_location_id'));
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('to_id','to_location_id'))<>1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Expected one to endpoint column on shuttle_trips';
  END IF;
  SET trip_to_column=(SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('to_id','to_location_id'));
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME IN ('from_id','from_location_id'))<>1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Expected one from endpoint column on shuttle_private_charter_bookings';
  END IF;
  SET charter_from_column=(SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME IN ('from_id','from_location_id'));
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME IN ('to_id','to_location_id'))<>1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Expected one to endpoint column on shuttle_private_charter_bookings';
  END IF;
  SET charter_to_column=(SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME IN ('to_id','to_location_id'));
  IF remapped=0 THEN
    IF (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_airports','shuttle_cities'))<>2 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incomplete location sources: restore backup before retrying';
    END IF;
    IF city_offset+(SELECT COALESCE(MAX(id),0) FROM shuttle_cities)>2147483647 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Merged location IDs exceed INT range';
    END IF;
    IF EXISTS (SELECT 1 FROM shuttle_cities c LEFT JOIN shuttle_airports a ON a.id=c.airport_id WHERE c.airport_id IS NOT NULL AND a.id IS NULL)
      OR EXISTS (SELECT 1 FROM shuttle_trips t LEFT JOIN shuttle_airports a ON a.id=t.airport_id LEFT JOIN shuttle_cities c ON c.id=t.city_id WHERE a.id IS NULL OR c.id IS NULL)
      OR EXISTS (SELECT 1 FROM shuttle_private_charter_bookings t LEFT JOIN shuttle_airports a ON a.id=t.airport_id LEFT JOIN shuttle_cities c ON c.id=t.city_id WHERE a.id IS NULL OR c.id IS NULL)
      OR EXISTS (SELECT 1 FROM shuttle_pickup_points p LEFT JOIN shuttle_airports a ON a.id=p.airport_id LEFT JOIN shuttle_cities c ON c.id=p.city_id WHERE (p.airport_id IS NOT NULL AND a.id IS NULL) OR (p.city_id IS NOT NULL AND c.id IS NULL) OR (p.airport_id IS NOT NULL AND (p.point_type<>'airport' OR p.city_id IS NOT NULL)) OR (p.city_id IS NOT NULL AND p.point_type<>'city') OR (p.user_address_id IS NULL AND p.airport_id IS NULL AND p.city_id IS NULL)) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid location references: repair source data before merging';
    END IF;
  END IF;
  CREATE TABLE IF NOT EXISTS `shuttle_locations` (
    `id` int(11) NOT NULL AUTO_INCREMENT,
    `type` enum('airport','city') NOT NULL,
    `name` varchar(255) NOT NULL,
    `airport_id` int(11) DEFAULT NULL,
    `active` tinyint(1) NOT NULL DEFAULT 1,
    `created_at` timestamp NULL DEFAULT current_timestamp(),
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_shuttle_location_type` (`id`,`type`),
    KEY `idx_shuttle_locations_type_active` (`type`,`active`),
    KEY `fk_shuttle_location_airport` (`airport_id`),
    CONSTRAINT `chk_shuttle_location_airport_owner` CHECK (`type`='city' OR `airport_id` IS NULL),
    CONSTRAINT `fk_shuttle_location_airport` FOREIGN KEY (`airport_id`) REFERENCES `shuttle_locations` (`id`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
  IF remapped=0 THEN
    INSERT INTO shuttle_locations(id,type,name,airport_id,active,created_at)
      SELECT id,'airport',name,NULL,active,created_at FROM shuttle_airports
      ON DUPLICATE KEY UPDATE name=VALUES(name),active=VALUES(active),created_at=VALUES(created_at);
    INSERT INTO shuttle_locations(id,type,name,airport_id,active,created_at)
      SELECT id+city_offset,'city',name,airport_id,active,created_at FROM shuttle_cities
      ON DUPLICATE KEY UPDATE name=VALUES(name),airport_id=VALUES(airport_id),active=VALUES(active),created_at=VALUES(created_at);
  END IF;
  -- Remove only FKs pointing at legacy location tables. Other booking/history FKs stay intact.
  OPEN old_fks;
  fk_loop: LOOP
    FETCH old_fks INTO old_table,old_fk;
    IF finished=1 THEN LEAVE fk_loop; END IF;
    SET @drop_location_fk=CONCAT('ALTER TABLE `',old_table,'` DROP FOREIGN KEY `',old_fk,'`');
    PREPARE drop_stmt FROM @drop_location_fk; EXECUTE drop_stmt; DEALLOCATE PREPARE drop_stmt;
  END LOOP;
  CLOSE old_fks;
  ALTER TABLE shuttle_pickup_points ADD COLUMN IF NOT EXISTS location_id INT NULL;
  IF remapped=0 THEN
    START TRANSACTION;
    SET @merge_city_offset=city_offset;
    SET @trip_timestamp_clause=IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='updated_at'),',updated_at=updated_at','');
    SET @remap_endpoints=CONCAT('UPDATE shuttle_trips SET `',trip_from_column,'`=IF(from_type=''city'',`',trip_from_column,'`+?,`',trip_from_column,'`),`',trip_to_column,'`=IF(to_type=''city'',`',trip_to_column,'`+?,`',trip_to_column,'`)',@trip_timestamp_clause);
    PREPARE remap_endpoints_stmt FROM @remap_endpoints; EXECUTE remap_endpoints_stmt USING @merge_city_offset,@merge_city_offset; DEALLOCATE PREPARE remap_endpoints_stmt;
    SET @remap_endpoints=CONCAT('UPDATE shuttle_private_charter_bookings SET `',charter_from_column,'`=IF(from_type=''city'',`',charter_from_column,'`+?,`',charter_from_column,'`),`',charter_to_column,'`=IF(to_type=''city'',`',charter_to_column,'`+?,`',charter_to_column,'`)');
    PREPARE remap_endpoints_stmt FROM @remap_endpoints; EXECUTE remap_endpoints_stmt USING @merge_city_offset,@merge_city_offset; DEALLOCATE PREPARE remap_endpoints_stmt;
    UPDATE shuttle_pickup_points SET city_id=IF(city_id IS NULL,NULL,city_id+city_offset);
    UPDATE shuttle_pickup_points SET location_id=COALESCE(airport_id,city_id);
    UPDATE hyper_core_location_merge_state SET remapped=1 WHERE id=1;
    COMMIT;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND COLUMN_NAME='airport_id' AND EXTRA NOT LIKE '%GENERATED%') THEN
    -- Older databases may never have had this check. Keep the conversion atomic.
    SET @old_stop_check=IF(EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points'
        AND CONSTRAINT_NAME='chk_shuttle_standard_stop_owner' AND CONSTRAINT_TYPE='CHECK'),
      'DROP CONSTRAINT chk_shuttle_standard_stop_owner, ','');
    SET @convert_stops=CONCAT('ALTER TABLE shuttle_pickup_points ',@old_stop_check,
      'DROP COLUMN airport_id, DROP COLUMN city_id,
       ADD COLUMN airport_id INT GENERATED ALWAYS AS (CASE WHEN point_type=''airport'' THEN location_id END) STORED,
       ADD COLUMN city_id INT GENERATED ALWAYS AS (CASE WHEN point_type=''city'' THEN location_id END) STORED,
       ADD CONSTRAINT chk_shuttle_standard_stop_owner CHECK (user_address_id IS NOT NULL OR location_id IS NOT NULL)');
    PREPARE convert_stops_stmt FROM @convert_stops; EXECUTE convert_stops_stmt; DEALLOCATE PREPARE convert_stops_stmt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND CONSTRAINT_NAME='fk_shuttle_trips_from') THEN
    SET @endpoint_fk_sql=CONCAT('ALTER TABLE shuttle_trips ADD CONSTRAINT fk_shuttle_trips_from FOREIGN KEY (`',trip_from_column,'`,from_type) REFERENCES shuttle_locations(id,type)');
    PREPARE endpoint_fk_stmt FROM @endpoint_fk_sql; EXECUTE endpoint_fk_stmt; DEALLOCATE PREPARE endpoint_fk_stmt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND CONSTRAINT_NAME='fk_shuttle_trips_to') THEN
    SET @endpoint_fk_sql=CONCAT('ALTER TABLE shuttle_trips ADD CONSTRAINT fk_shuttle_trips_to FOREIGN KEY (`',trip_to_column,'`,to_type) REFERENCES shuttle_locations(id,type)');
    PREPARE endpoint_fk_stmt FROM @endpoint_fk_sql; EXECUTE endpoint_fk_stmt; DEALLOCATE PREPARE endpoint_fk_stmt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND CONSTRAINT_NAME='fk_shuttle_charters_from') THEN
    SET @endpoint_fk_sql=CONCAT('ALTER TABLE shuttle_private_charter_bookings ADD CONSTRAINT fk_shuttle_charters_from FOREIGN KEY (`',charter_from_column,'`,from_type) REFERENCES shuttle_locations(id,type)');
    PREPARE endpoint_fk_stmt FROM @endpoint_fk_sql; EXECUTE endpoint_fk_stmt; DEALLOCATE PREPARE endpoint_fk_stmt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND CONSTRAINT_NAME='fk_shuttle_charters_to') THEN
    SET @endpoint_fk_sql=CONCAT('ALTER TABLE shuttle_private_charter_bookings ADD CONSTRAINT fk_shuttle_charters_to FOREIGN KEY (`',charter_to_column,'`,to_type) REFERENCES shuttle_locations(id,type)');
    PREPARE endpoint_fk_stmt FROM @endpoint_fk_sql; EXECUTE endpoint_fk_stmt; DEALLOCATE PREPARE endpoint_fk_stmt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND CONSTRAINT_NAME='fk_shuttle_point_location') THEN
    ALTER TABLE shuttle_pickup_points ADD CONSTRAINT fk_shuttle_point_location FOREIGN KEY (location_id,point_type) REFERENCES shuttle_locations(id,type);
  END IF;
  DROP TABLE IF EXISTS shuttle_cities;
  DROP TABLE IF EXISTS shuttle_airports;
  DROP TABLE hyper_core_location_merge_state;
END//
CALL merge_shuttle_locations()//
DROP PROCEDURE merge_shuttle_locations//
DELIMITER ;
