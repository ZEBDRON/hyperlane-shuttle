// Runs MariaDB without a network listener against a disposable, empty data directory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const available = ['mariadbd', 'mariadb-install-db'].every(binary => spawnSync('which', [binary]).status === 0);
const database = path.join(__dirname, '../database');
// Bootstrap mode accepts a stored procedure on one line; DELIMITER is client syntax.
const migration = fs.readFileSync(path.join(database, 'migrations/20261115-trip-locations.sql'), 'utf8')
  .replace(/^--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const locationMigration = fs.readFileSync(path.join(database, 'migrations/20261115-location-fields.sql'), 'utf8')
  .replace(/^--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const mergeMigration = fs.readFileSync(path.join(database, 'migrations/20261115-merge-locations.sql'), 'utf8')
  .replace(/^--.*$/gm, '').replace(/^[ \t]+--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const endpointMigration = fs.readFileSync(path.join(database, 'migrations/20261115-rename-location-endpoints.sql'), 'utf8')
  .replace(/^--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const retirementMigration = fs.readFileSync(path.join(database, 'migrations/20261115-remove-private-charters.sql'), 'utf8')
  .replace(/^--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const bookingCleanup = fs.readFileSync(path.join(database, 'migrations/20261115-cleanup-booking-columns.sql'), 'utf8')
  .replace(/^--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const airportCleanup = fs.readFileSync(path.join(database, 'migrations/20261115-remove-airport-id.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const locationLegacy = `
CREATE TABLE shuttle_airports(id INT PRIMARY KEY, name VARCHAR(255), code VARCHAR(30), region_name VARCHAR(255));
CREATE TABLE shuttle_cities(id INT PRIMARY KEY, name VARCHAR(255), airport_id INT, region_name VARCHAR(255));
INSERT INTO shuttle_airports VALUES(1,'Terrace Airport','YXT','BC'),(2,'Other Airport','OTHER','BC');
INSERT INTO shuttle_cities VALUES(9,'Kitimat',NULL,'BC'),(10,'Prince Rupert',1,'BC'),(11,'Other City',2,'BC');
`;
const legacy = `
CREATE TABLE shuttle_airports (id INT PRIMARY KEY) ENGINE=InnoDB;
CREATE TABLE shuttle_cities (id INT PRIMARY KEY) ENGINE=InnoDB;
CREATE TABLE shuttle_routes (id INT PRIMARY KEY, from_type ENUM('airport','city') NOT NULL, from_id INT NOT NULL, to_type ENUM('airport','city') NOT NULL, to_id INT NOT NULL, active TINYINT NOT NULL, airport_id INT AS (CASE WHEN from_type='airport' AND to_type='city' THEN from_id WHEN from_type='city' AND to_type='airport' THEN to_id END) STORED, city_id INT AS (CASE WHEN from_type='airport' AND to_type='city' THEN to_id WHEN from_type='city' AND to_type='airport' THEN from_id END) STORED) ENGINE=InnoDB;
CREATE TABLE shuttle_trips (id INT PRIMARY KEY, route_id INT NOT NULL, trip_date DATE NOT NULL, active TINYINT NOT NULL, KEY idx_shuttle_trips_route_date(route_id,trip_date), CONSTRAINT fk_shuttle_trips_route FOREIGN KEY(route_id) REFERENCES shuttle_routes(id) ON DELETE CASCADE) ENGINE=InnoDB;
CREATE TABLE shuttle_bookings (id INT PRIMARY KEY, trip_id INT, CONSTRAINT history_trip FOREIGN KEY(trip_id) REFERENCES shuttle_trips(id)) ENGINE=InnoDB;
CREATE TABLE shuttle_private_charter_bookings (id INT PRIMARY KEY, booking_id INT NOT NULL, route_id INT NOT NULL, CONSTRAINT fk_shuttle_private_charters_route FOREIGN KEY(route_id) REFERENCES shuttle_routes(id), CONSTRAINT charter_booking FOREIGN KEY(booking_id) REFERENCES shuttle_bookings(id)) ENGINE=InnoDB;
INSERT INTO shuttle_airports VALUES(1);
INSERT INTO shuttle_cities VALUES(9);
INSERT INTO shuttle_routes(id,from_type,from_id,to_type,to_id,active) VALUES(1,'airport',1,'city',9,1),(2,'city',9,'airport',1,1),(3,'airport',1,'city',9,0);
INSERT INTO shuttle_trips VALUES(1,1,'2030-01-01',1),(2,2,'2030-01-01',1),(3,3,'2030-01-01',1);
INSERT INTO shuttle_bookings VALUES(1,1),(2,NULL);
INSERT INTO shuttle_private_charter_bookings VALUES(1,2,2);
`;
const mergeFixture = `
ALTER TABLE shuttle_airports ADD name VARCHAR(255) NOT NULL DEFAULT 'Terrace', ADD active TINYINT NOT NULL DEFAULT 1, ADD created_at TIMESTAMP NULL;
ALTER TABLE shuttle_cities ADD name VARCHAR(255) NOT NULL DEFAULT 'Kitimat', ADD airport_id INT NULL, ADD active TINYINT NOT NULL DEFAULT 1, ADD created_at TIMESTAMP NULL;
UPDATE shuttle_cities SET airport_id=1;
INSERT INTO shuttle_cities(id,name,airport_id) VALUES(1,'Prince Rupert',1);
ALTER TABLE shuttle_trips ADD updated_at TIMESTAMP NULL;
CREATE TABLE shuttle_pickup_points(id INT PRIMARY KEY,point_type ENUM('airport','city') NOT NULL,airport_id INT NULL,city_id INT NULL,user_address_id BIGINT NULL,
 CONSTRAINT chk_shuttle_standard_stop_owner CHECK(user_address_id IS NOT NULL OR point_type='airport' AND airport_id IS NOT NULL AND city_id IS NULL OR point_type='city' AND city_id IS NOT NULL AND airport_id IS NULL),
 CONSTRAINT fk_shuttle_points_airport FOREIGN KEY(airport_id) REFERENCES shuttle_airports(id), CONSTRAINT fk_shuttle_points_city FOREIGN KEY(city_id) REFERENCES shuttle_cities(id)) ENGINE=InnoDB;
INSERT INTO shuttle_pickup_points VALUES(1,'airport',1,NULL,NULL),(2,'city',NULL,1,NULL),(3,'city',NULL,9,NULL),(4,'city',NULL,NULL,77);
`;
const mergedCheck = "(SELECT COUNT(*) FROM shuttle_locations)=3 AND (SELECT type FROM shuttle_locations WHERE id=1)='airport' AND (SELECT type FROM shuttle_locations WHERE id=2)='city' AND (SELECT city_id FROM shuttle_trips WHERE id=2)=10 AND (SELECT from_id FROM shuttle_private_charter_bookings WHERE id=1)=10 AND (SELECT airport_id FROM shuttle_locations WHERE id=10)=1 AND (SELECT location_id FROM shuttle_pickup_points WHERE id=2)=2 AND (SELECT city_id FROM shuttle_pickup_points WHERE id=3)=10 AND (SELECT user_address_id FROM shuttle_pickup_points WHERE id=4)=77 AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=1 AND NOT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_airports','shuttle_cities','hyper_core_location_merge_state'))";
// A failure in SQL assertions causes the server process to exit unsuccessfully.
const check = (condition, message) => `CREATE PROCEDURE assert_result() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL assert_result();\nDROP PROCEDURE assert_result;\n`;

test('MariaDB schema and migration preserve trip/charter history, reject bad locations, and allow restart', { skip: !available }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-trip-test-'));
  try {
    const init = spawnSync('mariadb-install-db', ['--no-defaults', `--datadir=${dir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    const run = sql => {
      const result = spawnSync('mariadbd', ['--no-defaults', '--bootstrap', `--datadir=${dir}`, '--skip-networking', `--log-error=${dir}/server.log`], { input: sql, encoding: 'utf8' });
      return { status: result.status, log: result.stderr + (fs.existsSync(`${dir}/server.log`) ? fs.readFileSync(`${dir}/server.log`, 'utf8') : '') };
    };
    let result = run('CREATE DATABASE fresh;\nUSE fresh;\n' + fs.readFileSync(path.join(database, 'schema.sql'), 'utf8') + migration + locationMigration + mergeMigration + endpointMigration + endpointMigration + retirementMigration + bookingCleanup + airportCleanup + airportCleanup);
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE migrated;\nUSE migrated;\n' + legacy + migration + migration + check(`(SELECT COUNT(*) FROM shuttle_trips WHERE airport_id=1 AND city_id=9)=3 AND (SELECT direction FROM shuttle_trips WHERE id=2)='city_to_airport' AND (SELECT active FROM shuttle_trips WHERE id=3)=0 AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=1 AND (SELECT direction FROM shuttle_private_charter_bookings WHERE id=1)='city_to_airport' AND (SELECT booking_id FROM shuttle_private_charter_bookings WHERE id=1)=2 AND NOT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_routes')`, 'Migration lost trip or charter history'));
    assert.equal(result.status, 0, result.log);
    result = run("CREATE DATABASE invalid;\nUSE invalid;\n" + legacy + "UPDATE shuttle_routes SET to_type='airport' WHERE id=1;\n" + migration);
    assert.notEqual(result.status, 0, 'Invalid endpoints must stop migration');
    result = run("USE invalid;\n" + check("EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='route_id')", 'Validation changed trip schema') + "UPDATE shuttle_routes SET to_type='city' WHERE id=1;\n" + migration);
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE interrupted;\nUSE interrupted;\n' + legacy + 'ALTER TABLE shuttle_private_charter_bookings ADD from_id INT NULL, ADD CONSTRAINT injected_migration_failure CHECK(from_id IS NULL);\n' + migration);
    assert.notEqual(result.status, 0, 'Simulated second-table DDL failure must surface');
    result = run('USE interrupted;\n' + check("NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='route_id') AND EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='route_id')", 'Unexpected partial migration state') + 'ALTER TABLE shuttle_private_charter_bookings DROP CONSTRAINT injected_migration_failure;\n' + migration + check("(SELECT COUNT(*) FROM shuttle_trips)=3 AND (SELECT booking_id FROM shuttle_private_charter_bookings WHERE id=1)=2", 'Restart lost history'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE locations;\nUSE locations;\n' + locationLegacy + locationMigration + locationMigration + check("(SELECT airport_id FROM shuttle_cities WHERE id=9)=1 AND (SELECT airport_id FROM shuttle_cities WHERE id=10)=1 AND (SELECT airport_id FROM shuttle_cities WHERE id=11)=2 AND NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_airports','shuttle_cities') AND COLUMN_NAME IN ('code','region_name'))", 'Location fields or kiosk mapping migration failed'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE conflicting_locations;\nUSE conflicting_locations;\n' + locationLegacy + 'UPDATE shuttle_cities SET airport_id=2 WHERE id=9;\n' + locationMigration);
    assert.notEqual(result.status, 0, 'Conflicting kiosk associations must stop migration');
    result = run('USE conflicting_locations;\n' + check("EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_airports' AND COLUMN_NAME='code') AND (SELECT airport_id FROM shuttle_cities WHERE id=9)=2", 'Failed validation changed location data') + 'UPDATE shuttle_cities SET airport_id=NULL WHERE id=9;\n' + locationMigration);
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE merged CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;\nUSE merged;\n' + legacy + migration + mergeFixture + mergeMigration + mergeMigration + check(mergedCheck, 'Merge lost or duplicated location associations'));
    assert.equal(result.status, 0, result.log);
    result = run("USE merged;\nINSERT INTO shuttle_trips(id,from_type,from_id,to_type,to_id,trip_date,active) VALUES(4,'airport',2,'city',10,'2030-01-01',1);\n");
    assert.notEqual(result.status, 0, 'Composite foreign key must reject a city as airport');
    result = run('CREATE DATABASE merge_interrupted CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;\nUSE merge_interrupted;\n' + legacy + migration + mergeFixture + 'ALTER TABLE shuttle_pickup_points DROP CONSTRAINT chk_shuttle_standard_stop_owner;\n' + mergeMigration.replace('SET @old_stop_check=', "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Injected failure after remapping'; SET @old_stop_check="));
    assert.notEqual(result.status, 0, 'Simulated post-remapping DDL failure must surface');
    result = run('USE merge_interrupted;\n' + check("(SELECT remapped FROM hyper_core_location_merge_state WHERE id=1)=1 AND (SELECT city_id FROM shuttle_trips WHERE id=2)=10", 'Remapping checkpoint was not saved') + mergeMigration + check(mergedCheck, 'Retry remapped location IDs twice'));
    assert.equal(result.status, 0, result.log);
    result = run('USE merged;\n' + endpointMigration + endpointMigration + check(mergedCheck.replaceAll('from_id', 'from_location_id'), 'Renaming endpoints changed location data') + check("(SELECT from_location_id FROM shuttle_trips WHERE id=2)=10 AND (SELECT to_location_id FROM shuttle_trips WHERE id=2)=1 AND (SELECT direction FROM shuttle_trips WHERE id=2)='city_to_airport' AND NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_trips','shuttle_private_charter_bookings') AND COLUMN_NAME IN ('from_id','to_id'))", 'Endpoint names or projections not updated'));
    assert.equal(result.status, 0, result.log);
    result = run("USE merged;\nINSERT INTO shuttle_trips(id,from_type,from_location_id,to_type,to_location_id,trip_date,active) VALUES(4,'airport',2,'city',10,'2030-01-01',1);\n");
    assert.notEqual(result.status, 0, 'Renaming must preserve endpoint type foreign keys');
    result = run('CREATE DATABASE legacy_route_columns;\nUSE legacy_route_columns;\n' + legacy + 'ALTER TABLE shuttle_routes DROP COLUMN airport_id, DROP COLUMN city_id;\nALTER TABLE shuttle_trips DROP FOREIGN KEY fk_shuttle_trips_route, DROP INDEX idx_shuttle_trips_route_date, ADD CONSTRAINT legacy_trip_route FOREIGN KEY(route_id) REFERENCES shuttle_routes(id);\nALTER TABLE shuttle_private_charter_bookings DROP FOREIGN KEY fk_shuttle_private_charters_route, ADD CONSTRAINT legacy_charter_route FOREIGN KEY(route_id) REFERENCES shuttle_routes(id);\n' + migration + migration + check("(SELECT airport_id FROM shuttle_trips WHERE id=1)=1 AND (SELECT city_id FROM shuttle_trips WHERE id=2)=9 AND (SELECT direction FROM shuttle_private_charter_bookings WHERE id=1)='city_to_airport' AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=1 AND NOT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_routes')", 'Legacy routes without projections lost booking locations'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE merge_without_old_stop_check CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;\nUSE merge_without_old_stop_check;\n' + legacy + migration + mergeFixture + 'ALTER TABLE shuttle_pickup_points DROP CONSTRAINT chk_shuttle_standard_stop_owner;\n' + mergeMigration + mergeMigration + check(mergedCheck, 'Merge without legacy stop constraint lost references') + check("EXISTS(SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND CONSTRAINT_NAME='chk_shuttle_standard_stop_owner' AND CONSTRAINT_TYPE='CHECK')", 'New stop ownership constraint was not installed'));
    assert.equal(result.status, 0, result.log);
    for (const [name, rename] of [
      ['renamed_endpoints', endpointMigration],
      ['mixed_endpoints', 'ALTER TABLE shuttle_private_charter_bookings RENAME COLUMN from_id TO from_location_id, RENAME COLUMN to_id TO to_location_id;\n'],
    ]) {
      result = run('CREATE DATABASE ' + name + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;\nUSE ' + name + ';\n' + legacy + migration + mergeFixture + 'ALTER TABLE shuttle_private_charter_bookings DROP FOREIGN KEY charter_booking, DROP COLUMN booking_id;\n' + mergeMigration.replace('SET @endpoint_fk_sql=', "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Injected failure before endpoint foreign keys'; SET @endpoint_fk_sql="));
      assert.notEqual(result.status, 0, 'Simulated incomplete merge must preserve checkpoint');
      result = run('USE ' + name + ';\n' + check("(SELECT remapped FROM hyper_core_location_merge_state WHERE id=1)=1 AND (SELECT city_id FROM shuttle_trips WHERE id=2)=10", 'Expected remapped checkpoint before rename') + rename + mergeMigration + endpointMigration + mergeMigration + check(mergedCheck.replaceAll('from_id', 'from_location_id'), 'Merge retry with renamed endpoints lost references') + check("(SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_trips','shuttle_private_charter_bookings') AND COLUMN_NAME IN ('from_location_id','to_location_id') AND REFERENCED_TABLE_NAME='shuttle_locations')=4", 'Renamed endpoint foreign keys were not installed'));
      assert.equal(result.status, 0, result.log);
    }
    result = run("USE merged;\nALTER TABLE shuttle_bookings ADD service_mode ENUM('shuttle','private_charter') NOT NULL DEFAULT 'shuttle';\nUPDATE shuttle_bookings SET service_mode='private_charter' WHERE id=2;\nCREATE TABLE preserved_payments (id INT PRIMARY KEY, booking_id INT NOT NULL, FOREIGN KEY(booking_id) REFERENCES shuttle_bookings(id)) ENGINE=InnoDB;\nINSERT INTO preserved_payments VALUES(1,2);\n" + retirementMigration + retirementMigration + endpointMigration + check("NOT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings') AND (SELECT COUNT(*) FROM shuttle_bookings)=2 AND (SELECT booking_id FROM preserved_payments WHERE id=1)=2 AND (SELECT service_mode FROM shuttle_bookings WHERE id=2)='private_charter' AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=1", 'Charter removal lost booking/payment history'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE retirement_blocked;\nUSE retirement_blocked;\nCREATE TABLE hyper_core_location_merge_state(id INT PRIMARY KEY);\nCREATE TABLE shuttle_private_charter_bookings(id INT PRIMARY KEY);\n' + retirementMigration);
    assert.notEqual(result.status, 0, 'Incomplete location migration must block charter removal');
    result = run('USE retirement_blocked;\n' + check("EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_private_charter_bookings')", 'Blocked retirement removed charter table'));
    assert.equal(result.status, 0, result.log);
    result = run("USE merged;\nALTER TABLE shuttle_bookings ADD alt_phone VARCHAR(50) NULL, ADD address TEXT NULL, ADD INDEX idx_shuttle_bookings_service_mode(service_mode), ADD CONSTRAINT legacy_service_trip CHECK(service_mode='shuttle' AND trip_id IS NOT NULL OR service_mode='private_charter' AND trip_id IS NULL);\nCREATE TABLE preserved_user_profile(id INT PRIMARY KEY,alt_phone VARCHAR(50),address TEXT);\nINSERT INTO preserved_user_profile VALUES(1,'+15555550101','Profile address');\n" + bookingCleanup + bookingCleanup + check("NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings' AND COLUMN_NAME IN ('alt_phone','address','service_mode')) AND (SELECT COUNT(*) FROM shuttle_bookings)=2 AND (SELECT trip_id IS NULL FROM shuttle_bookings WHERE id=2) AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=1 AND (SELECT booking_id FROM preserved_payments WHERE id=1)=2 AND (SELECT address FROM preserved_user_profile WHERE id=1)='Profile address'", 'Booking cleanup lost history or changed profile columns'));
    assert.equal(result.status, 0, result.log);
    result = run("USE merged;\nINSERT INTO shuttle_trips(id,from_type,from_location_id,to_type,to_location_id,trip_date,active) VALUES(4,'city',2,'city',10,'2030-01-01',1);\n" + airportCleanup);
    assert.notEqual(result.status, 0, 'Invalid same-type endpoints must stop airport cleanup');
    result = run('USE merged;\n' + check("EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_locations' AND COLUMN_NAME='airport_id')", 'Validation removed airport association') + 'DELETE FROM shuttle_trips WHERE id=4;\n' + airportCleanup + airportCleanup + check("NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_locations','shuttle_trips','shuttle_pickup_points') AND COLUMN_NAME='airport_id') AND (SELECT from_location_id FROM shuttle_trips WHERE id=2)=10 AND (SELECT to_location_id FROM shuttle_trips WHERE id=2)=1 AND (SELECT location_id FROM shuttle_pickup_points WHERE id=2)=2 AND (SELECT user_address_id FROM shuttle_pickup_points WHERE id=4)=77 AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=1 AND (SELECT COUNT(*) FROM shuttle_bookings)=2 AND (SELECT booking_id FROM preserved_payments WHERE id=1)=2 AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND INDEX_NAME='idx_shuttle_trips_locations_date' AND COLUMN_NAME IN ('from_location_id','to_location_id','trip_date'))=3", 'Airport cleanup changed canonical locations or booking/payment history'));
    assert.equal(result.status, 0, result.log);
    result = run("USE merged;\nINSERT INTO shuttle_trips(id,from_type,from_location_id,to_type,to_location_id,trip_date,active) VALUES(4,'airport',2,'city',10,'2030-01-01',1);\n");
    assert.notEqual(result.status, 0, 'Airport cleanup must preserve endpoint type constraints');
    result = run("CREATE DATABASE cleanup_ambiguous;\nUSE cleanup_ambiguous;\nCREATE TABLE shuttle_bookings(id INT PRIMARY KEY,trip_id INT,service_mode VARCHAR(30),alt_phone VARCHAR(50),address TEXT);\nINSERT INTO shuttle_bookings VALUES(1,7,'private_charter',NULL,NULL);\n" + bookingCleanup);
    assert.notEqual(result.status, 0, 'Ambiguous retired trip links must prevent cleanup');
    result = run('USE cleanup_ambiguous;\n' + check("EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings' AND COLUMN_NAME='service_mode')", 'Blocked cleanup removed service marker'));
    assert.equal(result.status, 0, result.log);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
