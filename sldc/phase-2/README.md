# Phase 2 legacy database baseline

> Historical migration runbook: the enable/disable switches described here have been retired. Use the current [Hyper Core runtime configuration](../../apps/hyper-core/README.md#normal-runtime-configuration).


The TypeORM schemas describe all 15 shuttle tables observed in the local MariaDB database. HyperCore registers these mappings with synchronization disabled globally and per table. The database remains responsible for column defaults, automatic timestamps, and constraints. Future repositories should expose explicit projections. The user mapping excludes password hashes and OTP codes from default entity selects.

Legacy INT IDs are numbers inside the persistence layer. BIGINT address IDs and foreign keys are strings, as are DECIMAL amounts. Convert to API IDs and integer cents at the service boundary without floating-point arithmetic. Keep `DATE` and `TIME` as service-local strings. For wall-clock `DATETIME` fields such as charter departure, use a raw string projection and explicit Vancouver interpretation, since TypeORM hydrates `DATETIME` and `TIMESTAMP` entities as JavaScript dates.

| Reference | Enforcement in the observed local schema |
| --- | --- |
| `shuttle_routes.from_type/from_id` and `to_type/to_id` | Logical reference to an airport or city selected by endpoint type |
| `shuttle_bookings.promo_code` | Logical reference to promo code text |
| `shuttle_private_charter_bookings.booking_number` | Foreign key to the unique booking number |
| Address, stop, trip, user and booking references | Foreign keys as recorded in the entity schemas, including nullable columns and observed delete/update actions |

The local bookings-to-trips foreign key has `ON DELETE CASCADE`. Confirm the deployed action before any retirement or deletion workflow. Phase 2 preserves the relationship as observed.

## Capture and reconcile

Run from the Hyperlane Shuttle repository root. Use a quiet staging copy and a SELECT-only account with access to the shuttle tables and their metadata. Pause schema changes during capture. The command checks all mapped columns, keys, indexes and foreign keys, hashes each table's DDL excluding its current auto-increment counter, and captures exact row counts plus financial and passenger totals in a consistent read-only snapshot. It exits nonzero on schema mismatch. The hash captures differences such as defaults and collations when comparing two reports. Run the [Phase 0 audit](../phase-0/README.md) for raw DDL and integrity findings.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
npm run hyper-core:build
# Use a private directory outside the repository for reports.
(umask 077; node apps/hyper-core/scripts/run.cjs baseline development > /path/to/private/before.json)
```

For staging, select `baseline staging` with staging runtime settings in `.env.staging` or supplied by the deployment environment. Set `ENV_FILE_ENABLED=false` for an environment-only run. Store the successful report with the database backup and release record. The report is the baseline checkpoint for the existing schema. Taking it performs no writes, repairs, seeding, or migration bookkeeping. Unexpected columns or constraints are review items. Update the mappings only after comparing the staging evidence with the actual legacy consumers.

Apply additive infrastructure migrations with the separate migration account and deployment lock after the backup restore has been verified. Use `migrate staging` with the staging selectors and migration credentials. The existing infrastructure migration creates HyperCore tables and TypeORM bookkeeping separately from the shuttle tables. Capture a second baseline and compare the per-table counts, DDL hashes and reconciliation totals while writes are paused. Stop if the reports differ unexpectedly. Raw reports contain business aggregates and belong with private deployment evidence.

## PHP compatibility window

The PHP app stays the booking and reminder writer during this phase. Keep legacy columns, status values, constraints and callback URLs. Future additive changes need compatible reads and a rollout plan before any cleanup. Verify legacy booking, charter, admin, payment return and reminder paths against a staging copy with outbound providers disabled.

The sibling `hyperlane-ca` repository contains PHP's request-time bootstrap hook. The [PHP patch](php-disable-runtime-schema.patch) removes its automatic invocation, including the repairs, sample seeding and admin reset it triggers. The patch was checked against the sibling checkout and remains unapplied there. After staging the schema and verifying backups, apply it from that checkout using `git apply --check` followed by `git apply` with the patch's absolute path. Keep any legacy maintenance invocation explicit and operator controlled. Avoid running the old setup routine on an optimized schema because it can alter columns, seed records and reset credentials.

Phase 2 acceptance requires the staging baseline, unchanged reconciliation after infrastructure migration, and staging smoke checks with the PHP compatibility patch applied. Local baseline evidence does not substitute for these deployment checks.
