# Phase 3 catalog, fleet and schedule

> Historical migration runbook: the enable/disable switches described here have been retired. Use the current [Hyper Core runtime configuration](../../apps/hyper-core/README.md#normal-runtime-configuration).


HyperCore serves airport, city, standard stop, route and upcoming trip catalog reads. The admin API also exposes vehicles, inactive records, and create/update operations. Dates and times are Vancouver service-local values. Trips read `trip_date` and `departure_time`. Trip edits also write the minute/text mirrors while PHP readers are being rolled over. The fare boundary uses integer CAD cents. Trip status, publishing, vehicle capacity, vehicle activation, city airport grouping and stop defaults remain separate fields.

| Operation | API under `/api/v1` |
| --- | --- |
| Public catalog | `GET /catalog/{airports,cities,stops,routes,trips}` |
| Upcoming schedule | `GET /catalog/trips?route_id=1&trip_date=2026-12-20` |
| Admin list | `GET /admin/catalog/{airports,cities,stops,routes,vehicles,trips}` |
| Admin create or replace | `POST /admin/catalog/{resource}` and `PUT /admin/catalog/{resource}/{id}` |

List endpoints accept `page` and `pageSize`. Public schedules contain published scheduled/open trips and omit staff assignments. Seat availability and booking cutoffs still belong to the existing PHP booking flow. Admin routes require an active persisted user session. Super admins, airport admins and dispatchers can edit, while read-only staff can list. Writes require the existing CSRF token and allowed Origin. HyperCore login and real session issuance are Phase 4. The PHP admin workflow continues to handle trip completion with attached bookings and its notification side effects.

Route writes for airport↔city use `airport_id`, `city_id` and `direction`. The API returns those projections and compatible typed endpoints. Existing route endpoints stay fixed in the admin API so a route change cannot silently reinterpret attached bookings or charters. Stop writes use `point_type` and `owner_id`. The database enforces one matching owner for standard stops and preserves private custom-address stops. Existing public PHP checkout already verifies the active standard stop against the trip endpoint. HyperCore provides a transaction-scoped stop validator for its future booking writer.

## Schema and compatibility

Stored projections on `shuttle_routes` compute the normalized airport/city/direction columns from the legacy endpoint pair. The migration adds airport and city foreign keys. Existing PHP inserts and updates keep the projections synchronized. The local schema contained six airport↔city routes and two active same-type routes with no attached trips or charters. Same-type routes keep their IDs and typed endpoints and have null airport↔city projections. Review deployed usage and obtain a scope decision before enforcing an airport↔city-only model.

Local review found no duplicate directed routes, inconsistent trip time representations, invalid standard-stop owners, or legacy bus columns/tables. Repeat the Phase 0 integrity audit in staging. Duplicate routes and historical IDs remain intact. The migration refuses invalid endpoints, malformed or contradictory times, invalid standard-stop ownership, and active legacy bus assignments that require explicit mapping. It fills missing canonical times only when the legacy values agree. It retains old fields for the Phase 10 cleanup.

## Rollout

Run commands from the Hyperlane Shuttle repository root. First verify the Phase 2 baseline and backup restore. Pause legacy writes and jobs during schema deployment and reconciliation. Use the separate migration account.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
npm run hyper-core:build
# Configure .env.staging and supply migration credentials separately.
HYPER_CORE_CATALOG_MIGRATION=true node apps/hyper-core/scripts/run.cjs migrate staging
# With staging runtime credentials, save the result privately.
node apps/hyper-core/scripts/run.cjs baseline staging
```

Set `ENV_FILE_ENABLED=false` for a deployment that supplies all settings through process environment variables.

The Phase 2 baseline command recognizes the projected schema after migration. Expect route and stop DDL hashes to change, with unchanged row counts, money and passenger aggregates. MySQL/MariaDB DDL commits separately. If the rollout is interrupted, inspect actual constraints and columns before retrying. Verify stored generated foreign keys and CHECK support on the deployed engine.

After the schema migration, apply the Phase 2 PHP patch that disables request-time repairs and the [Phase 3 PHP compatibility patch](php-catalog-compatibility.patch) in the separate PHP repository. The latter moves checkout and availability route lookup and the kiosk to the normalized fields, keeps same-type route lookup, switches display, trip listing and reminders to canonical time, and removes PHP admin bus writes. Legacy route ID filters remain valid. Apply with `git apply --check` and `git apply` from the sibling repository using the patch's absolute path. Smoke-test booking, kiosk, charter, admin, manifest, receipt and reminder flows on staging before enabling traffic or jobs.

Local verification used disposable MariaDB with a schema-only copy and synthetic rows. Migration, re-run, post-migration baseline, foreign keys, ownership checks, legacy route updates, canonical trip writes and role restrictions passed. PHP syntax checks passed for the patched files. Production schema rollout, deployed route-scope approval, real login sessions and PHP staging smoke tests remain open.
