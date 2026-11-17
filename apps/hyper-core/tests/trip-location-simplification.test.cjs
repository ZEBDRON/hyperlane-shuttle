const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');
const available = ['mariadbd', 'mariadb-install-db'].every(binary => spawnSync('which', [binary]).status === 0);
const database = path.join(__dirname, '../database');
const migration = fs.readFileSync(path.join(database, 'migrations/20261117-simplify-trip-locations.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const cutoffMigration = fs.readFileSync(path.join(database, 'migrations/20261117-remove-booking-cutoff.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const legacy = `
CREATE TABLE shuttle_locations(id INT PRIMARY KEY,type ENUM('airport','city') NOT NULL,name VARCHAR(255),active TINYINT NOT NULL DEFAULT 1,UNIQUE KEY location_type(id,type)) ENGINE=InnoDB;
INSERT INTO shuttle_locations VALUES(1,'airport','Terrace',1),(2,'city','Kitimat',1),(3,'city','Prince Rupert',1);
CREATE TABLE shuttle_drivers(id INT PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO shuttle_drivers VALUES(12);
CREATE TABLE shuttle_trips(id INT PRIMARY KEY,from_location_id INT NOT NULL,from_type ENUM('airport','city') NOT NULL,to_location_id INT NOT NULL,to_type ENUM('airport','city') NOT NULL,trip_date DATE NOT NULL,active TINYINT NOT NULL DEFAULT 1,driver_id INT,
 airport_id INT GENERATED ALWAYS AS (CASE WHEN from_type='airport' AND to_type='city' THEN from_location_id WHEN from_type='city' AND to_type='airport' THEN to_location_id END) STORED,
 city_id INT GENERATED ALWAYS AS (CASE WHEN from_type='airport' AND to_type='city' THEN to_location_id WHEN from_type='city' AND to_type='airport' THEN from_location_id END) STORED,
 direction VARCHAR(15) GENERATED ALWAYS AS (CASE WHEN from_type='airport' AND to_type='city' THEN 'airport_to_city' WHEN from_type='city' AND to_type='airport' THEN 'city_to_airport' END) STORED,
 KEY idx_shuttle_trips_locations_date(city_id,direction,trip_date),KEY unrelated_trip_active(active),
 CONSTRAINT arbitrary_from_fk FOREIGN KEY(from_location_id,from_type) REFERENCES shuttle_locations(id,type),
 CONSTRAINT arbitrary_to_fk FOREIGN KEY(to_location_id,to_type) REFERENCES shuttle_locations(id,type),
 CONSTRAINT unrelated_driver_fk FOREIGN KEY(driver_id) REFERENCES shuttle_drivers(id),
 CONSTRAINT legacy_endpoint_types CHECK(from_type IN ('airport','city') AND to_type IN ('airport','city'))) ENGINE=InnoDB;
INSERT INTO shuttle_trips(id,from_location_id,from_type,to_location_id,to_type,trip_date,driver_id) VALUES(1,1,'airport',2,'city','2030-01-01',12),(2,2,'city',1,'airport','2030-01-01',12);
CREATE TABLE shuttle_bookings(id INT PRIMARY KEY,trip_id INT,FOREIGN KEY(trip_id) REFERENCES shuttle_trips(id)) ENGINE=InnoDB;
INSERT INTO shuttle_bookings VALUES(7,1),(8,2);
CREATE TABLE shuttle_payments(id INT PRIMARY KEY,booking_id INT,FOREIGN KEY(booking_id) REFERENCES shuttle_bookings(id)) ENGINE=InnoDB;
INSERT INTO shuttle_payments VALUES(9,7);
`;
const check = (condition, message) => `CREATE PROCEDURE assert_trip() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL assert_trip();\nDROP PROCEDURE assert_trip;\n`;
const simplified = "NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_type','to_type','airport_id','city_id','direction')) AND (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME IN ('from_location_id','to_location_id') AND REFERENCED_TABLE_NAME='shuttle_locations')=2 AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND INDEX_NAME='idx_shuttle_trips_locations_date')=3";

test('MariaDB trip simplification preserves links, derives both directions and rejects invalid endpoints', { skip: !available }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-trip-locations-'));
  try {
    const init = spawnSync('mariadb-install-db', ['--no-defaults', `--datadir=${dir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    const run = sql => {
      const result = spawnSync('mariadbd', ['--no-defaults', '--bootstrap', `--datadir=${dir}`, '--skip-networking', `--log-error=${dir}/server.log`], { input: sql, encoding: 'utf8', timeout: 60000 });
      return { status: result.status, log: result.stderr + (fs.existsSync(`${dir}/server.log`) ? fs.readFileSync(`${dir}/server.log`, 'utf8') : '') };
    };
    let result = run('CREATE DATABASE fresh;\nUSE fresh;\n' + fs.readFileSync(path.join(database, 'schema.sql'), 'utf8') + migration + migration + cutoffMigration + cutoffMigration + check(simplified, 'Fresh trip schema is not simplified'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE upgraded;\nUSE upgraded;\n' + legacy + migration + migration + check(simplified + " AND (SELECT COUNT(*) FROM shuttle_trips)=2 AND (SELECT from_location_id FROM shuttle_trips WHERE id=2)=2 AND (SELECT to_location_id FROM shuttle_trips WHERE id=2)=1 AND (SELECT driver_id FROM shuttle_trips WHERE id=1)=12 AND (SELECT trip_id FROM shuttle_bookings WHERE id=7)=1 AND (SELECT booking_id FROM shuttle_payments WHERE id=9)=7 AND EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND CONSTRAINT_NAME='unrelated_driver_fk') AND EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND INDEX_NAME='unrelated_trip_active')", 'Upgrade lost trip, booking, payment or staff references'));
    assert.equal(result.status, 0, result.log);
    // Execute the same projection expressions used by catalog/account/admin reads.
    const exports = {};
    const source = fs.readFileSync(path.join(__dirname, '../src/app/modules/catalog/trip-location-projection.ts'), 'utf8');
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports });
    const columns = Object.entries(exports.tripLocationProjection).map(([name, expression]) => `${expression} AS ${name}`).join(',');
    result = run('USE upgraded;\n' + `CREATE TABLE projected AS SELECT t.id,${columns} FROM shuttle_trips t ${exports.tripLocationJoins};\n` + check("(SELECT from_type FROM projected WHERE id=1)='airport' AND (SELECT to_type FROM projected WHERE id=2)='airport' AND (SELECT city_id FROM projected WHERE id=1)=2 AND (SELECT city_id FROM projected WHERE id=2)=2 AND (SELECT direction FROM projected WHERE id=1)='airport_to_city' AND (SELECT direction FROM projected WHERE id=2)='city_to_airport'", 'Derived endpoint fields changed'));
    assert.equal(result.status, 0, result.log);
    for (const [from, to] of [[1, 1], [1, 999]]) {
      result = run(`USE upgraded;\nINSERT INTO shuttle_trips(id,from_location_id,to_location_id,trip_date) VALUES(3,${from},${to},'2030-01-01');\n`);
      assert.notEqual(result.status, 0, 'Endpoint CHECK/FK must prevent identical or missing locations');
    }
    result = run("CREATE DATABASE invalid;\nUSE invalid;\n" + legacy + "INSERT INTO shuttle_trips(id,from_location_id,from_type,to_location_id,to_type,trip_date) VALUES(3,2,'city',3,'city','2030-01-01');\n" + migration);
    assert.notEqual(result.status, 0, 'Same-type legacy endpoints must stop migration before DDL');
    result = run('USE invalid;\n' + check("EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='from_type') AND (SELECT trip_id FROM shuttle_bookings WHERE id=8)=2", 'Validation altered source schema or bookings') + "UPDATE shuttle_trips SET to_type='airport',to_location_id=1 WHERE id=3;\n" + migration + check(simplified, 'Migration did not resume after data repair'));
    assert.equal(result.status, 0, result.log);
    result = run('USE upgraded;\nALTER TABLE shuttle_trips ADD booking_cutoff_minutes INT NOT NULL DEFAULT 60, ADD CONSTRAINT old_cutoff_check CHECK(booking_cutoff_minutes>=0), ADD INDEX old_cutoff_index(booking_cutoff_minutes);\n' + cutoffMigration + cutoffMigration + check("NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='booking_cutoff_minutes') AND (SELECT COUNT(*) FROM shuttle_trips)=2 AND (SELECT from_location_id FROM shuttle_trips WHERE id=1)=1 AND (SELECT to_location_id FROM shuttle_trips WHERE id=2)=1 AND (SELECT driver_id FROM shuttle_trips WHERE id=1)=12 AND (SELECT trip_id FROM shuttle_bookings WHERE id=7)=1 AND (SELECT booking_id FROM shuttle_payments WHERE id=9)=7 AND EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND CONSTRAINT_NAME='unrelated_driver_fk')", 'Cutoff removal changed trip/booking/payment references'));
    assert.equal(result.status, 0, result.log);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
