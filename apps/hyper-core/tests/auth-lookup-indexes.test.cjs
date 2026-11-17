const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const available = ['mariadbd', 'mariadb-install-db'].every(binary => spawnSync('which', [binary]).status === 0);
const database = path.join(__dirname, '../database');
const schema = fs.readFileSync(path.join(database, 'schema.sql'), 'utf8');
const create = name => schema.match(new RegExp('CREATE TABLE `' + name + '`[\\s\\S]*?ENGINE=[^;]+;'))[0] + '\n';
const migration = fs.readFileSync(path.join(database, 'migrations/20261117-auth-lookup-indexes.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const check = (condition, message) => `CREATE PROCEDURE assert_lookup() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL assert_lookup();\nDROP PROCEDURE assert_lookup;\n`;

test('MariaDB auth index upgrade backfills phones, tracks edits and preserves session cancellation', { skip: !available }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-auth-index-'));
  try {
    const init = spawnSync('mariadb-install-db', ['--no-defaults', `--datadir=${dir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    const run = (sql, expectedSuccess = true) => {
      const result = spawnSync('mariadbd', ['--no-defaults', '--bootstrap', `--datadir=${dir}`, '--skip-networking', `--log-error=${dir}/server.log`], { input: sql, encoding: 'utf8', timeout: 60000 });
      const log = result.stderr + (fs.existsSync(`${dir}/server.log`) ? fs.readFileSync(`${dir}/server.log`, 'utf8') : '');
      if (expectedSuccess) assert.equal(result.status, 0, log);
      else assert.notEqual(result.status, 0, 'Invalid schema must block migration');
      return log;
    };
    const users = create('shuttle_users');
    const challenges = create('hyper_core_otp_challenges');
    const oldUsers = users.split('\n').filter(line => !line.includes('phone_lookup')).join('\n');
    const oldChallenges = challenges.replace(',\n  KEY `idx_otp_challenges_session_hash` (`session_hash`)', '');
    run('CREATE DATABASE upgrade;\nUSE upgrade;\n' + create('shuttle_account_identities') + oldUsers + '\n' + oldChallenges.replace('hyper_core_otp_challenges', 'hyper_core_auth_challenges') + `
INSERT INTO shuttle_account_identities (id,email,account_kind) VALUES (1,'one@test.invalid','user'),(2,'two@test.invalid','user'),(3,'three@test.invalid','user'),(4,'four@test.invalid','user');
INSERT INTO shuttle_users (id,full_name,email,password_hash,phone,alt_phone) VALUES (1,'One','one@test.invalid','hash','+1 (604) 555-0123','+919562661412'),(2,'Two','two@test.invalid','hash','   ','+91 95626 61412'),(3,'Three','three@test.invalid','hash','604-555-0123',NULL),(4,'Four','four@test.invalid','hash',NULL,NULL);
INSERT INTO hyper_core_auth_challenges VALUES (1,'phone',UNHEX(REPEAT('11',16)),UNHEX(REPEAT('22',32)),UNHEX(REPEAT('33',32)),UNHEX(REPEAT('44',32)),'2030-01-01',3),(2,'email',UNHEX(REPEAT('55',16)),UNHEX(REPEAT('22',32)),UNHEX(REPEAT('33',32)),UNHEX(REPEAT('44',32)),'2030-01-01',4),(3,'phone',UNHEX(REPEAT('66',16)),UNHEX(REPEAT('22',32)),UNHEX(REPEAT('33',32)),UNHEX(REPEAT('77',32)),'2030-01-01',5);
` + migration + migration
      + check("(SELECT phone_lookup FROM shuttle_users WHERE id=1)='16045550123' AND (SELECT phone_lookup FROM shuttle_users WHERE id=2)='919562661412' AND (SELECT phone_lookup FROM shuttle_users WHERE id=4)=''", 'Primary or alternate backfill changed')
      + check("(SELECT COUNT(*) FROM shuttle_users WHERE phone_lookup IN ('16045550123','6045550123'))=2", 'Local and international duplicates lost')
      + `UPDATE shuttle_users SET alt_phone='+1 250 555 0100' WHERE id=2;
UPDATE shuttle_users SET phone='  ',alt_phone='+91 95626 61412' WHERE id=1;
`
      + check("(SELECT phone_lookup FROM shuttle_users WHERE id=2)='12505550100' AND (SELECT phone_lookup FROM shuttle_users WHERE id=1)='919562661412'", 'Generated phones did not follow contact edits')
      + check("EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_users' AND INDEX_NAME='idx_shuttle_users_phone_lookup' AND COLUMN_NAME='phone_lookup' AND NON_UNIQUE=1) AND EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_otp_challenges' AND INDEX_NAME='idx_otp_challenges_session_hash' AND COLUMN_NAME='session_hash' AND NON_UNIQUE=1)", 'Lookup indexes missing')
      + check("(SELECT COUNT(*) FROM hyper_core_otp_challenges)=3 AND (SELECT remaining FROM hyper_core_otp_challenges WHERE user_id=3)=5", 'Migration changed pending challenges')
      + "DELETE FROM hyper_core_otp_challenges WHERE session_hash=UNHEX(REPEAT('44',32));\n"
      + check("(SELECT COUNT(*) FROM hyper_core_otp_challenges)=1 AND (SELECT user_id FROM hyper_core_otp_challenges)=3", 'Cancellation affected another session'));
    // A previous attempt may have added the user column before failing on the old OTP name.
    run('CREATE DATABASE partial;\nUSE partial;\n' + create('shuttle_account_identities') + users + oldChallenges.replace('hyper_core_otp_challenges', 'hyper_core_auth_challenges') + migration + migration);
    run('CREATE DATABASE missing;\nUSE missing;\n' + create('shuttle_account_identities') + oldUsers + '\n');
    assert.match(run('USE missing;\n' + migration, false), /Neither old nor new OTP challenge table exists/);
    run('USE missing;\n' + check("NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_users' AND COLUMN_NAME='phone_lookup')", 'Invalid schema was partially altered'));
    run('CREATE DATABASE conflict;\nUSE conflict;\n' + create('shuttle_account_identities') + oldUsers + '\n' + oldChallenges + oldChallenges.replace('hyper_core_otp_challenges', 'hyper_core_auth_challenges'));
    assert.match(run('USE conflict;\n' + migration, false), /Both OTP tables exist/);
    run('USE conflict;\n' + check("(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('hyper_core_auth_challenges','hyper_core_otp_challenges'))=2 AND NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_users' AND COLUMN_NAME='phone_lookup')", 'Conflicting tables must be preserved without user schema changes'));
    run('CREATE DATABASE fresh;\nUSE fresh;\n' + create('shuttle_account_identities') + users + challenges + migration + migration);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
