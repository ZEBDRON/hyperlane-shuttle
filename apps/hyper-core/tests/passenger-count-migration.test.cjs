const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const available=['mariadbd','mariadb-install-db'].every(name=>spawnSync('which',[name]).status===0);
const root=path.join(__dirname,'../database');
const flatten=sql=>sql.replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean).join(';\n')+';\n';
const schema=fs.readFileSync(path.join(root,'schema.sql'),'utf8'),migration=flatten(fs.readFileSync(path.join(root,'migrations/20261122-single-passenger-count.sql'),'utf8'));
const removeAge=flatten(fs.readFileSync(path.join(root,'migrations/20261126-remove-passenger-age.sql'),'utf8'));
const passengerEmail=flatten(fs.readFileSync(path.join(root,'migrations/20261127-passenger-email.sql'),'utf8'));
const hasEmail="EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_booking_passengers' AND COLUMN_NAME='email')";
const noAge="NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_booking_passengers' AND COLUMN_NAME='age')";
const oldSchema=schema.replace('  `email` varchar(255) DEFAULT NULL,\n','').replace('  `passenger_total`', '  `passenger_adult` int NOT NULL DEFAULT 1,\n  `passenger_child` int NOT NULL DEFAULT 0,\n  `passenger_infant` int NOT NULL DEFAULT 0,\n  `passenger_total`').replace('  `age` int(11) DEFAULT NULL,\n','');
const check=condition=>`CREATE PROCEDURE assert_passengers() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Passenger migration damaged booking history'; END IF; END;\nCALL assert_passengers();\nDROP PROCEDURE assert_passengers;\n`;
test('passenger migrations remove stored ages while retaining totals, identities and contact history',{skip:!available},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hyperlane-passenger-count-'));
 try{
  const init=spawnSync('mariadb-install-db',['--no-defaults',`--datadir=${dir}`,'--auth-root-authentication-method=normal','--skip-test-db'],{encoding:'utf8',timeout:60000});assert.equal(init.status,0,init.stderr);
  const run=sql=>{const r=spawnSync('mariadbd',['--no-defaults','--bootstrap',`--datadir=${dir}`,'--skip-networking',`--log-error=${dir}/server.log`],{input:sql,encoding:'utf8',timeout:60000});assert.equal(r.status,0,r.stderr+(fs.existsSync(dir+'/server.log')?fs.readFileSync(dir+'/server.log','utf8'):''));};
  const seed="INSERT INTO shuttle_account_identities (id,email,account_kind) VALUES (1,'test@example.invalid','user');\nINSERT INTO shuttle_locations (id,type,name) VALUES (1,'airport','YXT'),(2,'city','Kitimat');\nINSERT INTO shuttle_trips (id,from_location_id,to_location_id,trip_date,seat_capacity) VALUES (1,1,2,'2030-01-01',15);\n";
  run('CREATE DATABASE upgrade;\nUSE upgrade;\n'+flatten(oldSchema)+seed+
   "INSERT INTO shuttle_bookings (id,booking_number,user_id,trip_id,passenger_adult,passenger_child,passenger_infant,passenger_total,booker_name,booker_email,booker_phone) VALUES (1,'KEEP-1',1,1,1,1,1,3,'Lead','test@example.invalid','123');\n"+
   "INSERT INTO shuttle_booking_passengers (id,booking_id,full_name,phone,notes) VALUES (42,1,'Existing','123','Historical note');\n"+migration+migration+
   check("(SELECT passenger_total FROM shuttle_bookings WHERE id=1)=3 AND (SELECT booking_id FROM shuttle_booking_passengers WHERE id=42)=1 AND (SELECT phone FROM shuttle_booking_passengers WHERE id=42)='123' AND (SELECT notes FROM shuttle_booking_passengers WHERE id=42)='Historical note' AND (SELECT age FROM shuttle_booking_passengers WHERE id=42) IS NULL AND NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_bookings' AND COLUMN_NAME IN ('passenger_adult','passenger_child','passenger_infant'))")+
   "INSERT INTO shuttle_booking_passengers (booking_id,full_name,age) VALUES (1,'Infant',0),(1,'Child',8);\n"+migration+check("(SELECT age FROM shuttle_booking_passengers WHERE full_name='Infant')=0 AND (SELECT age FROM shuttle_booking_passengers WHERE full_name='Child')=8")+removeAge+removeAge+passengerEmail+passengerEmail+check(hasEmail+" AND "+noAge+" AND (SELECT passenger_total FROM shuttle_bookings WHERE id=1)=3 AND (SELECT COUNT(*) FROM shuttle_booking_passengers)=3 AND (SELECT booking_id FROM shuttle_booking_passengers WHERE id=42)=1 AND (SELECT phone FROM shuttle_booking_passengers WHERE id=42)='123' AND (SELECT notes FROM shuttle_booking_passengers WHERE id=42)='Historical note'"));
  run('CREATE DATABASE fresh;\nUSE fresh;\n'+flatten(schema)+check(noAge)+migration+migration+removeAge+removeAge+passengerEmail+passengerEmail+check(noAge+" AND "+hasEmail));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
