# Phase 9 query performance and booking integrity

The read-only review script collects plans for owner dashboard counts, a route schedule, an assigned-driver booking page and a reminder window. On MariaDB it also collects observed rows and loops for each SELECT. It reports index definitions and integrity counts without contact data or database credentials.

Run from the repository root with a read-only database account and a private environment file. Capture the before report on the same representative staging copy that will be used for the after report.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
node --env-file=apps/hyper-core/.env.development sldc/phase-9/review.cjs --before
node --env-file=apps/hyper-core/.env.development sldc/phase-9/review.cjs
```

Use the staging configuration file or inject staging runtime DB settings when reviewing staging. `--before` selects the old reminder predicate. The command never runs a migration. Keep full reports private and compare plans on equivalent data and representative dates, routes, drivers and accounts.

## Observed plans

The existing local development schema had 1,414 trips and 540 bookings. Its original reminder query read 540 booking rows and did 116 trip lookups for the sampled day. It reported zero invalid service-mode assignments, address owners, unmatched charter rows and missing charter extensions in the sampled integrity checks.

The paired run used MariaDB 11.8.8 and a disposable fixture with 1,402 trips and 551 bookings. Observed counts are per sampled query, with loops included.

| Query | Before | After | Index decision |
| --- | --- | --- | --- |
| Owner dashboard | 551 bookings | 551 bookings | The sampled owner dominated the fixture. The real local sample used the existing user index and read 89 rows. `(user_id,created_at)` does not serve the current status grouping or ID sort. |
| Route schedule | 4 trips | 4 trips | The existing route/date index already narrows the schedule. The fixture switched to the new departure index with the same row count. |
| Driver list | 360 bookings and 360 trip lookups | 360 bookings and 360 trip lookups | The query sorts by booking ID and has no date filter. The small sample does not justify `(driver_id,trip_date)`. |
| Reminder window | 551 bookings and 136 trip lookups | 4 trips and 4 booking lookups | The worker now uses separate date/time bounds and the new `(trip_date,departure_time)` index. The existing booking trip FK index handled the lookup. |

The reminder plan shows less row work on this fixture. Timing and optimizer behavior still need confirmation on deployed data. The review does not justify the proposed wider route/status index or `(trip_id,status)` yet. API page size remains capped at 100 and page number is now capped at 1,000.

## Integrity migration and pool settings

The opt-in migration checks service mode, address ownership and charter links before adding the departure index and a booking trip/service-mode check. It changes the booking user and trip foreign keys to restrict deletion of parents with booking history. Deactivate those parents instead. Intentional booking-child cleanup rules and historical snapshots, contact and price fields, payment rows, attendance and message history are retained.

After verifying the backup and the preflight on a staging copy, run from the repository root with the separate migration account:

```sh
npm run hyper-core:build
HYPER_CORE_INTEGRITY_MIGRATION=true node apps/hyper-core/scripts/run.cjs migrate staging
node apps/hyper-core/scripts/run.cjs baseline staging
```

The migration uses the deployment lock and is safe to rerun after verifying any partial DDL. A deployment with unexpected FK names or invalid historical links needs review before applying it.

Budget the database connections across all processes. Per API instance allow `DB_POOL_MAX + SESSION_DB_POOL_MAX`, and per worker allow `DB_POOL_MAX`. Reserve additional capacity for PHP, migration and administrative sessions. Defaults are 10 ORM connections, 2 session connections and 50 queued requests per pool. Tune these to the measured database limit rather than raising per-process defaults.

Booking, payment, dispatch and outbox claim writes retry deadlocks with jitter, up to three total attempts. The retry covers transactional database work only. Network failures and ambiguous commits surface to the caller. Provider sends and Stripe calls stay outside retryable transactions.

Disposable verification covered before/after plans, migration reruns, the schema baseline, both parent-delete restrictions, service-mode enforcement, intentional passenger cleanup and bounded retry handling. Staging query evidence, provider/cutover validation and deployed pool sizing remain open.
