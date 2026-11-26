const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const available=['mariadbd','mariadb-install-db'].every(name=>spawnSync('which',[name]).status===0);
const root=path.join(__dirname,'../database');
const flatten=sql=>sql.replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const schema=flatten(fs.readFileSync(path.join(root,'schema.sql'),'utf8'));
const migration=fs.readFileSync(path.join(root,'migrations/20261127-remove-trip-seat-capacity.sql'),'utf8')
 .replace(/^\s*--.*$/gm,'').replace(/^DELIMITER .*$/gm,'').split('//').map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const check=condition=>`CREATE PROCEDURE verify_capacity_removal() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Capacity removal damaged trip history'; END IF; END;\nCALL verify_capacity_removal();\nDROP PROCEDURE verify_capacity_removal;\n`;
test('capacity migration preserves bookings and vehicles, handles missing constraints and reruns on fresh databases',{skip:!available},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hyperlane-trip-capacity-'));
 try{
  const init=spawnSync('mariadb-install-db',['--no-defaults',`--datadir=${dir}`,'--auth-root-authentication-method=normal','--skip-test-db'],{encoding:'utf8',timeout:60000});assert.equal(init.status,0,init.stderr);
  const run=sql=>{const result=spawnSync('mariadbd',['--no-defaults','--bootstrap',`--datadir=${dir}`,'--skip-networking',`--log-error=${dir}/server.log`],{input:sql,encoding:'utf8',timeout:60000});assert.equal(result.status,0,result.stderr+(fs.existsSync(dir+'/server.log')?fs.readFileSync(dir+'/server.log','utf8'):''));};
  const noColumn="NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='seat_capacity')";
  run('CREATE DATABASE upgraded;\nUSE upgraded;\n'+schema+
   "ALTER TABLE shuttle_trips ADD COLUMN seat_capacity INT NOT NULL DEFAULT 12, ADD CONSTRAINT chk_shuttle_trip_capacity CHECK(seat_capacity>0);\n"+
   "INSERT INTO shuttle_account_identities(id,email,account_kind) VALUES(1,'test@example.invalid','user');\n"+
   "INSERT INTO shuttle_locations(id,type,name) VALUES(1,'airport','YXT'),(2,'city','Kitimat');\n"+
   "INSERT INTO shuttle_vehicles(id,unit_number,passenger_capacity) VALUES(1,'VAN-1',15);\n"+
   "INSERT INTO shuttle_trips(id,from_location_id,to_location_id,trip_date,vehicle_id,status) VALUES(7,1,2,'2030-01-01',1,'open'),(8,2,1,'2030-01-01',NULL,'open');\n"+
   "INSERT INTO shuttle_bookings(id,booking_number,user_id,trip_id,booker_name,booker_email,booker_phone) VALUES(1,'KEEP-1',1,7,'Lead','test@example.invalid','123');\n"+
   migration+migration+check(noColumn+" AND (SELECT COUNT(*) FROM shuttle_trips)=2 AND (SELECT vehicle_id FROM shuttle_trips WHERE id=7)=1 AND (SELECT vehicle_id FROM shuttle_trips WHERE id=8) IS NULL AND (SELECT trip_id FROM shuttle_bookings WHERE id=1)=7 AND (SELECT passenger_capacity FROM shuttle_vehicles WHERE id=1)=15 AND EXISTS(SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND CONSTRAINT_NAME='chk_shuttle_trip_endpoints')"));
  run('USE upgraded;\nALTER TABLE shuttle_trips ADD COLUMN seat_capacity INT NOT NULL DEFAULT 12;\n'+migration+check(noColumn));
  run('CREATE DATABASE fresh;\nUSE fresh;\n'+schema+migration+migration+check(noColumn));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
