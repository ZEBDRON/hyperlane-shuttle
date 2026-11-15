// Run with node --env-file=<private runtime config> from the workspace root.
const mysql = require('mysql2/promise');
const { readFileSync } = require('node:fs');

const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, DB_TLS_ENABLED, DB_TLS_CA_PATH } = process.env;
const original = process.argv.includes('--before');
const dateRange = original
  ? "t.trip_date BETWEEN ? AND ? AND CONCAT(t.trip_date,' ',t.departure_time)>? AND CONCAT(t.trip_date,' ',t.departure_time)<=?"
  : `t.trip_date BETWEEN ? AND ? AND (t.trip_date>? OR (t.trip_date=? AND t.departure_time>?))
     AND (t.trip_date<? OR (t.trip_date=? AND t.departure_time<=?))`;

async function review() {
  if (!DB_HOST || !DB_NAME || !DB_USER) throw new Error('Missing database configuration');
  const db = await mysql.createConnection({
    host: DB_HOST, port: Number(DB_PORT || 3306), database: DB_NAME, user: DB_USER, password: DB_PASSWORD,
    connectTimeout: 5000,
    ...(DB_TLS_ENABLED === 'true' ? { ssl: { rejectUnauthorized: true,
      ...(DB_TLS_CA_PATH ? { ca: readFileSync(DB_TLS_CA_PATH, 'utf8') } : {}) } } : {}),
  });
  try {
    await db.query('SET SESSION TRANSACTION READ ONLY');
    const [[engine]] = await db.query('SELECT VERSION() AS version');
    const [[size]] = await db.query(`SELECT (SELECT COUNT(*) FROM shuttle_trips) AS trips,
      (SELECT COUNT(*) FROM shuttle_bookings) AS bookings`);
    const [[trip]] = await db.query("SELECT airport_id,city_id,direction,CAST(trip_date AS CHAR) AS day FROM shuttle_trips WHERE active=1 ORDER BY id DESC LIMIT 1");
    const [[owner]] = await db.query('SELECT user_id FROM shuttle_bookings GROUP BY user_id ORDER BY COUNT(*) DESC,user_id LIMIT 1');
    const [[driver]] = await db.query('SELECT driver_id FROM shuttle_trips WHERE driver_id IS NOT NULL GROUP BY driver_id ORDER BY COUNT(*) DESC,driver_id LIMIT 1');
    const day = trip?.day ?? '2000-01-01';
    const window = original ? [day,day,day+' 00:00:00',day+' 23:59:59']
      : [day,day,day,day,'00:00:00',day,day,'23:59:59'];
    const queries = {
      dashboard: ['SELECT b.status,COUNT(*) AS count FROM shuttle_bookings b LEFT JOIN shuttle_trips t ON t.id=b.trip_id WHERE b.user_id=? GROUP BY b.status ORDER BY b.status', [owner?.user_id ?? 0]],
      schedule: ["SELECT id,airport_id,city_id,direction,trip_date,departure_time,fare,status,active FROM shuttle_trips WHERE airport_id=? AND city_id=? AND direction=? AND trip_date=? AND active=1 AND status IN ('scheduled','open') ORDER BY trip_date,departure_time,id LIMIT 20", [trip?.airport_id ?? 0,trip?.city_id ?? 0,trip?.direction ?? 'airport_to_city',day]],
      driver: ['SELECT b.id,b.status,t.trip_date FROM shuttle_bookings b JOIN shuttle_trips t ON t.id=b.trip_id WHERE t.driver_id=? ORDER BY b.id DESC LIMIT 20', [driver?.driver_id ?? 0]],
      reminder: [`SELECT b.id FROM shuttle_trips t JOIN shuttle_bookings b ON b.trip_id=t.id WHERE ${dateRange}
        AND b.status='confirmed' AND t.active=1 AND t.status IN ('open','scheduled','full','delayed')
        AND COALESCE(b.reminder_1_sent,0)=0 AND COALESCE(b.reminder_2_sent,0)=0
        ORDER BY t.trip_date,t.departure_time,b.id LIMIT 200`, window],
    };
    const plans = {};
    for (const [name, [sql, params]] of Object.entries(queries)) {
      const [rows] = await db.query('EXPLAIN ' + sql, params);
      plans[name] = rows.map(({ table, type, key, rows, Extra }) => ({ table, type, key, estimatedRows: Number(rows), extra: Extra }));
      if (/MariaDB/i.test(engine.version)) {
        const [[runtime]] = await db.query('ANALYZE FORMAT=JSON ' + sql, params);
        const reads = [];
        function collect(value) {
          if (!value || typeof value !== 'object') return;
          if (value.table_name) reads.push({ table: value.table_name, rowsPerLoop: value.r_rows, loops: value.r_loops });
          for (const part of Object.values(value)) collect(part);
        }
        collect(JSON.parse(Object.values(runtime)[0]));
        plans[name] = { explain: plans[name], observed: reads };
      }
    }
    const [indexes] = await db.query(`SELECT TABLE_NAME AS tableName,INDEX_NAME AS name,
      GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shuttle_trips','shuttle_bookings')
      GROUP BY TABLE_NAME,INDEX_NAME ORDER BY TABLE_NAME,INDEX_NAME`);
    const [[integrity]] = await db.query(`SELECT
      (SELECT COUNT(*) FROM shuttle_bookings b WHERE (b.service_mode='shuttle' AND b.trip_id IS NULL)
        OR (b.service_mode='private_charter' AND b.trip_id IS NOT NULL)) AS invalidServiceMode,
      (SELECT COUNT(*) FROM shuttle_bookings b JOIN shuttle_user_addresses a ON a.id IN (b.pickup_address_id,b.dropoff_address_id)
        WHERE a.user_id<>b.user_id) AS invalidAddressOwner,
      (SELECT COUNT(*) FROM shuttle_private_charter_bookings c LEFT JOIN shuttle_bookings b ON b.booking_number=c.booking_number
        WHERE b.id IS NULL OR b.service_mode<>'private_charter') AS invalidCharter,
      (SELECT COUNT(*) FROM shuttle_bookings b LEFT JOIN shuttle_private_charter_bookings c ON c.booking_number=b.booking_number
        WHERE b.service_mode='private_charter' AND c.id IS NULL) AS missingCharter`);
    console.log(JSON.stringify({ engine: engine.version, queryVersion: original ? 'before' : 'after', size, indexes, plans, integrity }, null, 2));
  } finally {
    await db.end();
  }
}

review().catch(error => {
  console.error('Query review failed:', error.code ?? error.name);
  process.exitCode = 1;
});
