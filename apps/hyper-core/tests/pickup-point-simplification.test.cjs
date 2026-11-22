const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process');
const available = ['mariadbd','mariadb-install-db'].every(binary => spawnSync('which',[binary]).status === 0);
const root = path.join(__dirname,'../database');
const schema = fs.readFileSync(path.join(root,'schema.sql'),'utf8');
const flatten = sql => sql.replace(/^\s*--.*$/gm,'').split(';').map(s => s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const migration = fs.readFileSync(path.join(root,'migrations/20261122-simplify-pickup-points.sql'),'utf8')
  .replace(/^\s*--.*$/gm,'').replace(/^DELIMITER .*$/gm,'').split('//').map(s => s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const legacy = `CREATE TABLE shuttle_pickup_points (
 id int NOT NULL AUTO_INCREMENT PRIMARY KEY,
 point_type enum('airport','city') NOT NULL,
 location_id int NULL,
 city_id int GENERATED ALWAYS AS (CASE WHEN point_type='city' THEN location_id END) STORED,
 name varchar(255) NOT NULL,
 is_default tinyint NOT NULL DEFAULT 0,
 active tinyint NOT NULL DEFAULT 1,
 created_at timestamp NULL DEFAULT CURRENT_TIMESTAMP,
 user_address_id bigint NULL,
 KEY old_location (location_id,point_type), KEY old_address (user_address_id),
 CONSTRAINT old_location_fk FOREIGN KEY (location_id,point_type) REFERENCES shuttle_locations(id,type),
 CONSTRAINT old_address_fk FOREIGN KEY (user_address_id) REFERENCES shuttle_user_addresses(id),
 CONSTRAINT old_owner_check CHECK (user_address_id IS NOT NULL OR location_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;`;
const oldSchema = schema.replace(/CREATE TABLE `shuttle_pickup_points`[\s\S]*?ENGINE=[^;]+;/,legacy);
const check = (condition,message) => `CREATE PROCEDURE assert_points() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL assert_points();\nDROP PROCEDURE assert_points;\n`;
const seed = `INSERT INTO shuttle_account_identities (id,email,account_kind) VALUES (1,'test@example.invalid','user');
INSERT INTO shuttle_user_addresses (id,user_id,recipient_name,address_line1,city,postal_code) VALUES (7,1,'Test','Custom passenger street','Kitimat','V8C');
INSERT INTO shuttle_locations (id,type,name) VALUES (1,'airport','Airport'),(2,'city','Kitimat');
`;
test('pickup simplification preserves bookings, derives endpoint types, supports retries and blocks legacy private points', {skip:!available}, () => {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hyperlane-pickup-schema-'));
 try {
  const init=spawnSync('mariadb-install-db',['--no-defaults',`--datadir=${dir}`,'--auth-root-authentication-method=normal','--skip-test-db'],{encoding:'utf8',timeout:60000});assert.equal(init.status,0,init.stderr);
  const run=(sql,ok=true)=>{
   const result=spawnSync('mariadbd',['--no-defaults','--bootstrap',`--datadir=${dir}`,'--skip-networking',`--log-error=${dir}/server.log`],{input:sql,encoding:'utf8',timeout:60000});
   const log=result.stderr+(fs.existsSync(dir+'/server.log')?fs.readFileSync(dir+'/server.log','utf8'):'');
   if(ok)assert.equal(result.status,0,log);else assert.notEqual(result.status,0,'Invalid legacy data must block cleanup');return log;
  };
  run('CREATE DATABASE upgrade;\nUSE upgrade;\n'+flatten(oldSchema)+seed+`INSERT INTO shuttle_pickup_points (id,point_type,location_id,name,is_default) VALUES (42,'city',2,'Hotel',1),(43,'airport',1,'Arrivals',0);
INSERT INTO shuttle_trips (id,from_location_id,to_location_id,trip_date,seat_capacity) VALUES (9,1,2,'2030-01-01',10);
INSERT INTO shuttle_bookings (id,booking_number,user_id,trip_id,pickup_point_id,dropoff_address_id,booker_name,booker_email,booker_phone) VALUES (100,'TEST-100',1,9,42,7,'Test','test@example.invalid','123');
`+migration+migration+check("(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND COLUMN_NAME IN ('point_type','city_id','user_address_id'))=0 AND (SELECT COUNT(*) FROM shuttle_pickup_points)=2 AND (SELECT name FROM shuttle_pickup_points WHERE id=42)='Hotel' AND (SELECT is_default FROM shuttle_pickup_points WHERE id=42)=1 AND (SELECT pickup_point_id FROM shuttle_bookings WHERE id=100)=42 AND (SELECT dropoff_address_id FROM shuttle_bookings WHERE id=100)=7 AND (SELECT address_line1 FROM shuttle_user_addresses WHERE id=7)='Custom passenger street'",'Cleanup changed stop or booking history')+check("(SELECT l.type FROM shuttle_pickup_points p JOIN shuttle_locations l ON l.id=p.location_id WHERE p.id=42)='city' AND (SELECT l.type FROM shuttle_pickup_points p JOIN shuttle_locations l ON l.id=p.location_id WHERE p.id=43)='airport'",'Stop type derivation failed'));
  assert.match(run("USE upgrade;\nUPDATE shuttle_pickup_points SET location_id=999 WHERE id=42;\n",false),/foreign key constraint fails/i);
  assert.match(run("USE upgrade;\nUPDATE shuttle_pickup_points SET location_id=NULL WHERE id=42;\n",false),/cannot be null/i);
  run('CREATE DATABASE fresh;\nUSE fresh;\n'+flatten(schema)+migration+migration);
  run('CREATE DATABASE private_points;\nUSE private_points;\n'+flatten(oldSchema)+seed+"INSERT INTO shuttle_pickup_points (id,point_type,location_id,name,user_address_id) VALUES (42,'city',NULL,'Private pickup',7);\n");
  assert.match(run('USE private_points;\n'+migration,false),/Legacy custom pickup points exist/);
  run('USE private_points;\n'+check("(SELECT user_address_id FROM shuttle_pickup_points WHERE id=42)=7 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_pickup_points' AND COLUMN_NAME IN ('point_type','city_id','user_address_id'))=3",'Blocked cleanup discarded a private address'));
  run('CREATE DATABASE invalid_points;\nUSE invalid_points;\n'+flatten(oldSchema)+seed+"SET FOREIGN_KEY_CHECKS=0;\nINSERT INTO shuttle_pickup_points (point_type,location_id,name) VALUES ('city',999,'Broken location');\nSET FOREIGN_KEY_CHECKS=1;\n");
  assert.match(run('USE invalid_points;\n'+migration,false),/no valid parent location/);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
