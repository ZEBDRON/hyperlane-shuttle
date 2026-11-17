const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const available = ['mariadbd', 'mariadb-install-db'].every(binary => spawnSync('which', [binary]).status === 0);
const database = path.join(__dirname, '../database');
const schema = fs.readFileSync(path.join(database, 'schema.sql'), 'utf8');
const create = schema.match(/CREATE TABLE `hyper_core_otp_challenges`[\s\S]*?ENGINE=[^;]+;/)[0] + '\n';
const oldCreate = create.replace('hyper_core_otp_challenges', 'hyper_core_auth_challenges');
const migration = fs.readFileSync(path.join(database, 'migrations/20261117-rename-otp-challenges.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '').replace(/^DELIMITER .*$/gm, '').split('//')
  .map(statement => statement.trim().replace(/\s+/g, ' ')).filter(Boolean).join(';\n') + ';\n';
const check = (condition, message) => `CREATE PROCEDURE assert_otp() BEGIN IF NOT (${condition}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${message}'; END IF; END;\nCALL assert_otp();\nDROP PROCEDURE assert_otp;\n`;

test('OTP table rename preserves pending challenges, supports retries and refuses conflicting tables', { skip: !available }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-otp-rename-'));
  try {
    const init = spawnSync('mariadb-install-db', ['--no-defaults', `--datadir=${dir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    const run = sql => {
      const result = spawnSync('mariadbd', ['--no-defaults', '--bootstrap', `--datadir=${dir}`, '--skip-networking', `--log-error=${dir}/server.log`], { input: sql, encoding: 'utf8', timeout: 60000 });
      return { status: result.status, log: result.stderr + (fs.existsSync(`${dir}/server.log`) ? fs.readFileSync(`${dir}/server.log`, 'utf8') : '') };
    };
    let result = run('CREATE DATABASE upgrade;\nUSE upgrade;\n' + oldCreate + "\nINSERT INTO hyper_core_auth_challenges VALUES(7,'phone',UNHEX(REPEAT('11',16)),UNHEX(REPEAT('22',32)),UNHEX(REPEAT('33',32)),UNHEX(REPEAT('44',32)),'2030-01-01 12:00:00.123',3);\n" + migration + migration + check("(SELECT COUNT(*) FROM hyper_core_otp_challenges)=1 AND (SELECT remaining FROM hyper_core_otp_challenges WHERE user_id=7 AND channel='phone')=3 AND EXISTS(SELECT 1 FROM hyper_core_otp_challenges WHERE id=UNHEX(REPEAT('11',16)) AND proof=UNHEX(REPEAT('22',32)) AND contact_hash=UNHEX(REPEAT('33',32)) AND session_hash=UNHEX(REPEAT('44',32)) AND expires_at='2030-01-01 12:00:00.123') AND NOT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_auth_challenges') AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hyper_core_otp_challenges')=4", 'OTP rename changed pending challenge data or indexes'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE fresh;\nUSE fresh;\n' + create + migration);
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE conflict;\nUSE conflict;\n' + oldCreate + create + migration);
    assert.notEqual(result.status, 0, 'Both tables must block rename');
    result = run('USE conflict;\n' + check("(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('hyper_core_auth_challenges','hyper_core_otp_challenges'))=2", 'Conflict handling deleted a table'));
    assert.equal(result.status, 0, result.log);
    result = run('CREATE DATABASE missing;\nUSE missing;\n' + migration);
    assert.notEqual(result.status, 0, 'Missing auth schema must fail clearly');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
