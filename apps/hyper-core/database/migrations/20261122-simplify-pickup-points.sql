-- Stop API/worker/PHP writers and back up before applying this re-runnable migration.
-- No stop IDs or booking references are changed. Legacy custom points block cleanup.
DELIMITER //
DROP PROCEDURE IF EXISTS simplify_pickup_points//
CREATE PROCEDURE simplify_pickup_points()
BEGIN
  DECLARE clauses LONGTEXT DEFAULT '';
  DECLARE discovered LONGTEXT;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Missing shuttle_pickup_points; initialize the schema first';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND COLUMN_NAME='user_address_id') THEN
    SET @legacy_custom_points=0;
    SET @pickup_check='SELECT COUNT(*) INTO @legacy_custom_points FROM shuttle_pickup_points WHERE user_address_id IS NOT NULL';
    PREPARE pickup_check_stmt FROM @pickup_check; EXECUTE pickup_check_stmt; DEALLOCATE PREPARE pickup_check_stmt;
    IF @legacy_custom_points>0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Legacy custom pickup points exist; migrate their booking address references and retire those points before cleanup';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM shuttle_pickup_points p LEFT JOIN shuttle_locations l ON l.id=p.location_id WHERE l.id IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Pickup point has no valid parent location; repair it before cleanup';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND COLUMN_NAME='point_type') THEN
    SET @invalid_pickup_types=0;
    SET @pickup_check='SELECT COUNT(*) INTO @invalid_pickup_types FROM shuttle_pickup_points p JOIN shuttle_locations l ON l.id=p.location_id WHERE p.point_type<>l.type';
    PREPARE pickup_check_stmt FROM @pickup_check; EXECUTE pickup_check_stmt; DEALLOCATE PREPARE pickup_check_stmt;
    IF @invalid_pickup_types>0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Pickup point type disagrees with its parent location; repair it before cleanup';
    END IF;
  END IF;

  SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP FOREIGN KEY `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ',') INTO discovered
    FROM information_schema.KEY_COLUMN_USAGE WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points'
    AND REFERENCED_TABLE_NAME IS NOT NULL AND COLUMN_NAME IN ('point_type','city_id','user_address_id');
  IF discovered IS NOT NULL THEN SET clauses=CONCAT(clauses,discovered,','); END IF;
  SELECT GROUP_CONCAT(CONCAT('DROP CONSTRAINT `',REPLACE(CONSTRAINT_NAME,'`','``'),'`') SEPARATOR ',') INTO discovered
    FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points'
    AND CHECK_CLAUSE REGEXP '(^|[^[:alnum:]_])(point_type|city_id|user_address_id)([^[:alnum:]_]|$)';
  IF discovered IS NOT NULL THEN SET clauses=CONCAT(clauses,discovered,','); END IF;
  SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP INDEX `',REPLACE(INDEX_NAME,'`','``'),'`') SEPARATOR ',') INTO discovered
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points'
    AND INDEX_NAME<>'PRIMARY' AND COLUMN_NAME IN ('point_type','city_id','user_address_id');
  IF discovered IS NOT NULL THEN SET clauses=CONCAT(clauses,discovered,','); END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND CONSTRAINT_NAME='fk_shuttle_pickup_location' AND CONSTRAINT_TYPE='FOREIGN KEY') THEN
    SET clauses=CONCAT(clauses,'ADD CONSTRAINT fk_shuttle_pickup_location FOREIGN KEY (location_id) REFERENCES shuttle_locations(id),');
  END IF;
  SET @pickup_ddl=CONCAT('ALTER TABLE shuttle_pickup_points ',clauses,
    'DROP COLUMN IF EXISTS city_id,DROP COLUMN IF EXISTS point_type,DROP COLUMN IF EXISTS user_address_id,',
    'MODIFY COLUMN location_id int(11) NOT NULL,ADD INDEX IF NOT EXISTS idx_shuttle_pickup_location (location_id)');
  PREPARE pickup_stmt FROM @pickup_ddl; EXECUTE pickup_stmt; DEALLOCATE PREPARE pickup_stmt;
END//
CALL simplify_pickup_points()//
DROP PROCEDURE simplify_pickup_points//
DELIMITER ;
