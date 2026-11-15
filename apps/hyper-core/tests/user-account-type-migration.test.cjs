const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');

const database = path.join(__dirname, '../database');
const available = ['mariadbd', 'mariadb-install-db'].every(binary => spawnSync('which', [binary]).status === 0);
const migration = fs.readFileSync(path.join(database, 'migrations/20261115-remove-user-account-type.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/app/modules/auth/account-store.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText;
const projections = {};
new Function('require', 'exports', compiled)(require, projections);
const check = (condition, message) => `CREATE PROCEDURE verify_user_type() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL verify_user_type();\nDROP PROCEDURE verify_user_type;\n`;

test('MariaDB user account type cleanup preserves derived business types and booking snapshots, rejects mismatches, and reruns', { skip: !available }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-user-type-'));
  try {
    const init = spawnSync('mariadb-install-db', ['--no-defaults', `--datadir=${dir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    const run = sql => {
      const result = spawnSync('mariadbd', ['--no-defaults', '--bootstrap', `--datadir=${dir}`, '--skip-networking', `--log-error=${dir}/server.log`], { input: sql, encoding: 'utf8' });
      return { status: result.status, log: result.stderr + (fs.existsSync(`${dir}/server.log`) ? fs.readFileSync(`${dir}/server.log`, 'utf8') : '') };
    };
    const schema = fs.readFileSync(path.join(database, 'schema.sql'), 'utf8');
    let result = run('CREATE DATABASE fresh;\nUSE fresh;\n' + schema + migration + migration);
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE upgraded;\nUSE upgraded;\n' + schema + `
ALTER TABLE shuttle_users ADD account_type ENUM('individual','hotel','corporate','admin') NOT NULL DEFAULT 'individual';
INSERT INTO shuttle_account_identities(id,email,account_kind) VALUES (1,'customer@example.com','user'),(2,'hotel@example.com','user'),(3,'corporate@example.com','user');
INSERT INTO shuttle_users(id,role,account_type,company_name,full_name,email,phone,alt_phone,address,password_hash,email_verified,phone_verified,created_at,updated_at) VALUES
 (1,'customer','individual',NULL,'Customer','customer@example.com','+15555550101',NULL,'Address','hash-1',1,1,'2020-01-01','2021-01-01'),
 (2,'hotel','hotel','Hotel Company','Hotel','hotel@example.com',NULL,'+15555550102','Hotel address','hash-2',1,0,'2020-01-01','2021-01-01'),
 (3,'corporate','corporate','Corporate Company','Corporate','corporate@example.com',NULL,NULL,NULL,'hash-3',0,0,'2020-01-01','2021-01-01');
INSERT INTO shuttle_locations(id,type,name) VALUES(1,'airport','Airport'),(2,'city','City');
INSERT INTO shuttle_trips(id,from_type,from_location_id,to_type,to_location_id,trip_date,seat_capacity) VALUES(1,'airport',1,'city',2,'2030-01-01',12);
INSERT INTO shuttle_bookings(id,booking_number,user_id,account_type,trip_id,booker_name,booker_email,booker_phone)
 VALUES (1,'HISTORIC',2,'corporate',1,'Hotel','hotel@example.com','+15555550102');
` + migration + migration + `CREATE TABLE normalized_accounts AS SELECT ${projections.accountProjection('user')} FROM shuttle_users;\n` + check(`
 NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_users' AND COLUMN_NAME='account_type')
 AND (SELECT account_type FROM normalized_accounts WHERE id=1)='individual'
 AND (SELECT account_type FROM normalized_accounts WHERE id=2)='hotel'
 AND (SELECT account_type FROM normalized_accounts WHERE id=3)='corporate'
 AND (SELECT company_name FROM normalized_accounts WHERE id=2)='Hotel Company'
 AND (SELECT password_hash FROM normalized_accounts WHERE id=2)='hash-2'
 AND (SELECT alt_phone FROM normalized_accounts WHERE id=2)='+15555550102'
 AND (SELECT email_verified FROM normalized_accounts WHERE id=2)=1
 AND (SELECT updated_at FROM shuttle_users WHERE id=2)='2021-01-01'
 AND (SELECT account_type FROM shuttle_bookings WHERE id=1)='corporate'
 AND (SELECT COUNT(*) FROM shuttle_account_identities)=3`, 'Cleanup changed business types or account and booking data'));
    assert.equal(result.status, 0, result.log);
    result = run("CREATE DATABASE conflicting;\nUSE conflicting;\nCREATE TABLE shuttle_users(id INT PRIMARY KEY,role VARCHAR(30),account_kind VARCHAR(10),account_type VARCHAR(30));\nINSERT INTO shuttle_users VALUES(1,'customer','user','hotel');\n" + migration);
    assert.notEqual(result.status, 0, 'Mismatched role/type must stop migration');
    result = run('USE conflicting;\n' + check("(SELECT account_type FROM shuttle_users WHERE id=1)='hotel'", 'Conflict was silently rewritten') + "UPDATE shuttle_users SET account_type='individual' WHERE id=1;\n" + migration + migration);
    assert.equal(result.status, 0, result.log);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
