#!/usr/bin/env python3
"""Read-only legacy schema/data inventory. Uses mysql CLI and a private option file."""
import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import sys

TABLES = tuple('shuttle_' + name for name in (
    'users', 'user_addresses', 'airports', 'cities', 'pickup_points', 'routes',
    'vehicles', 'trips', 'promo_codes', 'bookings', 'private_charter_bookings',
    'booking_passengers', 'saved_passengers', 'payments', 'messages'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--defaults-extra-file', required=True, type=Path)
    parser.add_argument('--database', required=True)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--baseline', type=Path, help='Previous audit output for schema drift')
    args = parser.parse_args()
    credentials = args.defaults_extra_file.resolve(strict=True)
    if credentials.stat().st_mode & 0o077:
        parser.error('The credentials option file must be private (chmod 600).')
    if args.database.startswith('-'):
        parser.error('Invalid database name.')
    args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
    report = {'captured_at_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'scope': list(TABLES), 'results': {}, 'errors': [],
              'consistency': 'Separate read-only sessions; use a quiescent restored copy for reconciliation.'}

    def query(name, sql):
        # No PHP bootstrap, credentials in argv, or arbitrary SQL input.
        result = subprocess.run(['mysql', f'--defaults-extra-file={credentials}',
                                 '--batch', '--column-names', '--connect-timeout=10',
                                 '--database', args.database],
                                input='SET SESSION TRANSACTION READ ONLY;\n' + sql + ';\n',
                                text=True, capture_output=True, timeout=300)
        if result.returncode:
            # Server diagnostics can contain host/user details; keep them out of artifacts.
            report['errors'].append(name)
            return None
        report['results'][name] = result.stdout
        return result.stdout

    try:
        query('server', 'SELECT VERSION() AS version, @@version_comment AS distribution, '
              '@@sql_mode AS sql_mode, @@time_zone AS session_timezone, '
              '@@system_time_zone AS system_timezone, DATABASE() AS database_name')
        for table in TABLES:
            query(table + '.ddl', f'SHOW CREATE TABLE `{table}`')
            query(table + '.indexes', f'SHOW INDEX FROM `{table}`')
            query(table + '.count', f'SELECT COUNT(*) AS exact_rows FROM `{table}`')
        names = ','.join("'" + table + "'" for table in TABLES)
        query('columns', 'SELECT TABLE_NAME,COLUMN_NAME,ORDINAL_POSITION,COLUMN_TYPE,'
              'IS_NULLABLE,COLUMN_DEFAULT,EXTRA,COLLATION_NAME FROM information_schema.COLUMNS '
              f'WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ({names}) ORDER BY TABLE_NAME,ORDINAL_POSITION')
        query('constraints', 'SELECT TABLE_NAME,CONSTRAINT_NAME,CONSTRAINT_TYPE '
              'FROM information_schema.TABLE_CONSTRAINTS '
              f'WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ({names}) ORDER BY TABLE_NAME,CONSTRAINT_NAME')
        query('foreign_keys', 'SELECT TABLE_NAME,CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME '
              'FROM information_schema.KEY_COLUMN_USAGE '
              f'WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ({names}) '
              'AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION')
        query('delete_rules', 'SELECT TABLE_NAME,CONSTRAINT_NAME,UPDATE_RULE,DELETE_RULE '
              'FROM information_schema.REFERENTIAL_CONSTRAINTS '
              f'WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME IN ({names}) ORDER BY TABLE_NAME,CONSTRAINT_NAME')
        query('legacy_bus', "SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE FROM information_schema.COLUMNS "
              "WHERE TABLE_SCHEMA=DATABASE() AND (TABLE_NAME='shuttle_buses' OR "
              "(TABLE_NAME='shuttle_trips' AND COLUMN_NAME='bus_id')) ORDER BY TABLE_NAME,ORDINAL_POSITION")
        sql_path = Path(__file__).with_name('integrity.sql')
        for block in sql_path.read_text().split(';'):
            block = block.strip()
            if block:
                label, sql = block.split('\n', 1)
                query(label.removeprefix('-- '), sql)
        # Validate logical relationships even when the deployed FK is missing.
        refs = {
            'user_addresses': [('user_id', 'users')],
            'cities': [('airport_id', 'airports')],
            'pickup_points': [('airport_id', 'airports'), ('city_id', 'cities'), ('user_address_id', 'user_addresses')],
            'trips': [('route_id', 'routes'), ('driver_id', 'users'), ('vehicle_id', 'vehicles')],
            'bookings': [('user_id', 'users'), ('trip_id', 'trips'), ('pickup_point_id', 'pickup_points'),
                         ('dropoff_point_id', 'pickup_points'), ('pickup_address_id', 'user_addresses'), ('dropoff_address_id', 'user_addresses')],
            'private_charter_bookings': [('route_id', 'routes')],
            'booking_passengers': [('booking_id', 'bookings'), ('checked_by_driver_id', 'users')],
            'saved_passengers': [('user_id', 'users')], 'payments': [('booking_id', 'bookings')],
            'messages': [('trip_id', 'trips'), ('booking_id', 'bookings'), ('sent_by_user_id', 'users')],
        }
        for child, links in refs.items():
            for column, parent in links:
                query(f'orphan.{child}.{column}', f'SELECT c.id,c.`{column}` FROM `shuttle_{child}` c '
                      f'LEFT JOIN `shuttle_{parent}` p ON p.id=c.`{column}` '
                      f'WHERE c.`{column}` IS NOT NULL AND p.id IS NULL')
        if args.baseline:
            previous = json.loads((args.baseline / 'audit.json').read_text())['results']
            keys = [k for k in report['results'] if k.endswith(('.ddl', '.indexes')) or k in
                    ('columns', 'constraints', 'foreign_keys', 'delete_rules', 'legacy_bus')]
            report['schema_drift'] = {k: {'before': previous.get(k), 'after': report['results'][k]}
                                      for k in keys if previous.get(k) != report['results'][k]}
            report['baseline_only_keys'] = sorted(set(previous) - set(report['results']))
    except (OSError, subprocess.TimeoutExpired, ValueError) as error:
        report['errors'].append(type(error).__name__)
    finally:
        destination = args.output / 'audit.json'
        destination.write_text(json.dumps(report, indent=2) + '\n')
        os.chmod(destination, 0o600)
    print(f'Audit saved. Failed captures: {len(report["errors"])}. Review every integrity result and error.')
    return 1 if report['errors'] else 0


if __name__ == '__main__':
    sys.exit(main())
