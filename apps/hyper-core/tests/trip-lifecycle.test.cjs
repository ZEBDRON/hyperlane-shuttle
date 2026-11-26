const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process');
const available = ['mariadbd','mariadb-install-db'].every(binary => spawnSync('which',[binary]).status === 0);
const root = path.join(__dirname,'../database');
const schema = fs.readFileSync(path.join(root,'schema.sql'),'utf8');
const flatten = sql => sql.replace(/^\s*--.*$/gm,'').split(';').map(s => s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const migration = fs.readFileSync(path.join(root,'migrations/20261122-trip-lifecycle.sql'),'utf8')
 .replace(/^\s*--.*$/gm,'').replace(/^DELIMITER .*$/gm,'').split('//').map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const assertSql = (condition,message) => `CREATE PROCEDURE assert_lifecycle() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL assert_lifecycle();\nDROP PROCEDURE assert_lifecycle;\n`;
const oldSchema = schema.replace('  `trip_date` date NOT NULL,', '  `trip_date` date NOT NULL,\n  `seat_capacity` int NOT NULL,').replace("enum('draft','open','departed','completed','cancelled') NOT NULL DEFAULT 'draft'", "enum('scheduled','open','full','delayed','departed','completed','cancelled') NOT NULL DEFAULT 'open'")
 .replace('`estimated_departure_at` datetime DEFAULT NULL,','`active` tinyint NOT NULL DEFAULT 1,');
const seed = "INSERT INTO shuttle_locations (id,type,name) VALUES (1,'airport','YXT'),(2,'city','Kitimat');\n";
test('trip migration maps legacy states, preserves bookings and supports fresh installs and retries', {skip:!available},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hyperlane-trip-lifecycle-'));
 try{
  const init=spawnSync('mariadb-install-db',['--no-defaults',`--datadir=${dir}`,'--auth-root-authentication-method=normal','--skip-test-db'],{encoding:'utf8',timeout:60000});assert.equal(init.status,0,init.stderr);
  const run=sql=>{const r=spawnSync('mariadbd',['--no-defaults','--bootstrap',`--datadir=${dir}`,'--skip-networking',`--log-error=${dir}/server.log`],{input:sql,encoding:'utf8',timeout:60000});assert.equal(r.status,0,r.stderr+(fs.existsSync(dir+'/server.log')?fs.readFileSync(dir+'/server.log','utf8'):''));};
  const rows=['scheduled','open','full','delayed','departed','completed','cancelled'].flatMap((s,i)=>[0,1].map(active=>`(${i*2+active+1},1,2,'2030-01-01','07:00:00',15,'${s}',${active})`)).join(',');
  run('CREATE DATABASE upgraded;\nUSE upgraded;\n'+flatten(oldSchema)+seed+
   `INSERT INTO shuttle_trips (id,from_location_id,to_location_id,trip_date,departure_time,seat_capacity,status,active) VALUES ${rows};\n`+
   "INSERT INTO shuttle_account_identities (id,email,account_kind) VALUES (1,'test@example.invalid','user');\n"+
   "INSERT INTO shuttle_bookings (id,booking_number,user_id,trip_id,booker_name,booker_email,booker_phone) VALUES (1,'KEEP-1',1,6,'Test','test@example.invalid','123');\n"+
   migration+migration+assertSql("(SELECT COUNT(*) FROM shuttle_trips)=14 AND (SELECT COUNT(*) FROM shuttle_trips WHERE status='draft')=4 AND (SELECT COUNT(*) FROM shuttle_trips WHERE status='open')=4 AND (SELECT COUNT(*) FROM shuttle_trips WHERE status IN ('departed','completed','cancelled'))=6 AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=6 AND NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='active')",'Lifecycle migration lost state or references'));
  run("USE upgraded;\nUPDATE shuttle_trips SET estimated_departure_at='2030-01-01 08:00:00' WHERE id=8;\n"+migration+assertSql("(SELECT estimated_departure_at FROM shuttle_trips WHERE id=8)='2030-01-01 08:00:00'",'Retry lost delay estimate'));
  run('CREATE DATABASE fresh;\nUSE fresh;\n'+flatten(schema)+seed+migration+migration+
   "INSERT INTO shuttle_trips (id,from_location_id,to_location_id,trip_date) VALUES (99,1,2,'2030-01-01');\n"+
   assertSql("(SELECT status FROM shuttle_trips WHERE id=99)='draft' AND (SELECT estimated_departure_at FROM shuttle_trips WHERE id=99) IS NULL",'New trip default is not draft'));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
