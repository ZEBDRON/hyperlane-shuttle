# Phase 0 — inventory and decisions

Status: repository investigation and executable audit prepared; **production exit gate remains open**. Reviewed legacy source on 2026-11-07. No deployed database, Hostinger control panel, Stripe account or production scheduler was accessed. No data, jobs or PHP behavior was changed. A local schema is not evidence of deployed schema.

## Evidence and decisions

Legacy source root: `/Users/sebinalbert/repos/hyperlane-ca/shuttle`. Paths in this report are relative to that root unless stated otherwise.

| Area | Source evidence | Decision / outstanding evidence |
| --- | --- | --- |
| Schema | `sql/model.md`, `sql/plan.md`, `bootstrap.php:sh_ensure_schema()` and repair paths | All 15 tables retained. Capture deployed DDL/counts/constraints with the audit below. Fresh-create definitions are not a baseline. Repair paths differ, including passenger enums and legacy bus handling. |
| Charters | `bootstrap.php:sh_private_charter_fare`, `sh_booking_is_private_charter`, charter extension joins | Preserve charter feature/history. Operational retirement has not been requested. Business owner must confirm ongoing offering before redesign. |
| Saved passengers | `api/README.md`: saved-passengers GET/POST/PATCH/DELETE; `api/v1/index.php` | Preserve independent saved traveller profiles and booked snapshots. No retirement authorized. |
| Route scope | `sql/plan.md`, `bootstrap.php:sh_private_charter_fare` and airport/city route seeding | Inspected model targets airport↔city. Production route audit and business confirmation of future city↔city service are required before endpoint FK redesign. |
| Reminders | `cron-reminders.php`: 24h + 1h, recommendation every 15–30 minutes. `cron/send_booking_reminders.php`: 24h + 2h, recommendation every 10–15 minutes | Recommend **24h + 2h**, provisional; later path records flags only after successful email. Actual enabled command, cadence, timezone, duplicate jobs and last successful executions unknown. Keep all sent flags and both files until production ownership is established. |
| Service timezone | `bootstrap.php` sets `SHUTTLE_TIMEZONE=America/Vancouver` | Preserve Vancouver service dates and DST behavior. Collect host/cron timezone independently. |
| Hosting | Existing Nest scaffold in this repository | Actual Hostinger plan/runtime/storage/worker capability unverified. Do not treat PHP hosting or scaffold presence as Node hosting proof. |
| Recovery | No backup or restore evidence supplied | Staging copy, DB/file backups and isolated restore verification outstanding. No destructive migration may proceed. |

## Consumer and integration inventory

These are source consumers and documented URLs, not verified production traffic or account configuration.

| Consumer / integration | Entry points / contract | Migration implication |
| --- | --- | --- |
| Public booking and printed QR | `index.php`, `trip-times.php`, `shuttle.js`; `README-SHUTTLE-BOOKING.txt` documents `https://hyperlane.ca/shuttle/index.php` | Preserve URL or add an explicit redirect. Inventory printed QR destinations, aliases and inbound access logs with operator. |
| Accounts/customer dashboard | `login.php`, `register-user.php`, `verify.php`, `logout.php`, `dashboard.php`, `user/` | Preserve OTP, session, CSRF, ownership, saved passengers and historical contact snapshots. |
| Dispatch/admin/driver | `admin.php`, `admin/`, `driver.php`, `views/` | Preserve role/assignment access, manifests, messages, receipts and exports. |
| JSON API | `api/v1/index.php?route=…`, `api/v1/bookings.php`, `support.php`, `runtime.php`; complete method/route matrix in `api/README.md` | Session/auth/OTP/logout, dashboard/bookings/options/edit/status, passengers/edit/check-in, trips/status, profile and saved-passenger CRUD. Credentials + CSRF required. Creation/checkout/registration remain PHP flows. |
| Angular clients | Legacy API README describes booking/admin/driver clients. Current Nx `apps/booking`, `apps/admin`, `apps/driver` contain generated welcome views | Do not infer deployed client use from scaffold. Collect deployed build versions, API origins, access logs and any third-party consumers. |
| Public Stripe checkout | `bootstrap.php:sh_create_stripe_checkout` (Checkout Sessions endpoint), `payment-success.php`, `payment-cancel.php` | Inventory unsettled sessions, booking/payment mapping, mode/currency, return URLs and reconciliation owner privately. Public success handler currently marks paid from return parameters and updates attempts by booking ID; carry forward Phase 7 correction, never treat return URL as payment evidence. |
| Kiosk Stripe | `kiosk.php`, `kiosk.js`, `includes/kiosk.php`, `kiosk-webhook.php`, `KIOSK.md` | Documented endpoint `https://hyperlane.ca/shuttle/kiosk-webhook.php`; events completed, async_payment_succeeded, expired. Verify actual endpoint registration, signing secret presence, retries, mode and outstanding sessions in Stripe. Do not log secrets/session IDs in this report. |
| Notifications | `bootstrap.php`, `templates/`; configuration key mapping in `../tasks.md` | SMTP email, Twilio SMS, SMS webhook fallback, WhatsApp Graph/templates. Confirm enabled channels, sandbox recipients, provider callbacks and sender ownership per environment. |
| Address entry | `includes/custom-addresses.php`, Google Places configuration | Preserve BC/city validation and custom snapshots. Inventory browser key restrictions and manual-entry fallback without copying credentials. |
| Receipt/static files | `receipt.php`, `assets/`, `templates/`, configured PDF asset | Back up approved assets and any external receipt/template path. Determine durable storage path and write permissions for Node. |
| Scheduler | Both reminder paths above; bootstrap can also perform runtime repair/cleanup | Export all Hostinger cron entries, external scheduler calls, webhook routes and manual operational jobs. Identify owner and last run; do not execute a PHP bootstrap merely to inspect schema. |

## Read-only database capture

Requirements: Python 3.9+, MySQL/MariaDB `mysql` CLI and a dedicated **SELECT-only** database user with metadata visibility for all 15 tables. Prefer a quiescent restored copy for full scans; exact counts and integrity joins may be expensive. Sessions are individually read-only, not a shared point-in-time snapshot. The script never imports PHP or performs repairs.

Create a private option file outside the repository with `[client]` connection settings (host, port, user, password and the installed client's verified TLS options). Set permissions `chmod 600`. Do not pass passwords on the command line. Use an explicitly named production database only for a read-only capture; never assume local credentials describe production.

```sh
python3 sldc/phase-0/audit.py --defaults-extra-file /secure/audit.cnf --database DEPLOYED_DATABASE --output /secure/evidence/production-before
python3 sldc/phase-0/audit.py --defaults-extra-file /secure/staging-audit.cnf --database STAGING_DATABASE --output /secure/evidence/staging-restored --baseline /secure/evidence/production-before
```

Output is `audit.json`: server version/mode/timezones, each table's SHOW CREATE TABLE, SHOW INDEX and exact count, column metadata, constraints/delete rules, legacy bus presence, logical orphan checks and integrity result sets. Drift compares captured DDL/indexes/metadata against an earlier capture; review benign AUTO_INCREMENT differences separately. Comparing production and restored staging also establishes drift independently of PHP definitions. Compare live columns/enums/defaults/FKs with `sql/model.md` and bootstrap repair definitions manually and record deviations below; the tool does not claim PHP schema equivalence.

Any failed query makes the command exit nonzero and lists its label in `errors`. Missing tables/columns are evidence of drift, never a clean integrity result. Empty successful integrity results mean no matching anomalies at capture time. Nonempty results require review; manifest row counts may legitimately differ in historical data. Time text outside 24-hour HH:MM is flagged for manual interpretation, not automatically converted. No corrective SQL is provided. Reports contain internal identifiers/DDL and must stay private; do not commit raw evidence.

For every anomaly record: audit label, affected internal IDs, expected rule, operational explanation, proposed resolution, reviewer and reconciliation evidence. Preserve IDs and historical money/contact snapshots. Resolve conflicting direct/indirect address ownership individually. Record every unexpected/missing column or constraint, not only the known 15-table model. Check external views/triggers/events/routines and tables referring to these tables with the database operator before eventual retirement.

## Backup, staging and restore procedure

An authorized operator must execute this against verified source/destination identifiers; there is no automatic restore against a potentially live database.

1. Record environment, database identifier, database/client versions, UTC timestamp, release/source revision and the backup operator. Export production cron configuration and non-secret runtime settings. Store secrets in the destination secret manager separately.
2. Capture a consistent database backup with the engine-compatible `mysqldump`/`mariadb-dump`, including triggers, routines and events where used. For InnoDB use `--single-transaction --quick --hex-blob`; freeze DDL and coordinate nontransactional tables. Use a private defaults file first in CLI options. Verify privileges and process exit status; encrypt and checksum the resulting backup. Back up the entire relevant database when cross-table dependencies exist, not only the 15 shuttle tables.
3. Back up deployed PHP/static files, receipt assets, templates and any uploaded/durable files; record checksums, permissions and external paths. Keep encrypted configuration backups access restricted. Record retention and recovery objectives with the operator.
4. Provision an isolated, explicitly named staging database/user and separate file paths. Disable outbound delivery, cron, DB events and live Stripe/webhooks **before** importing or starting any application. Database dumps may contain enabled events: review/disable them in the isolated restore. Never connect restored PHP bootstrap to production.
5. Restore with the matching client into that isolated target. Capture exit status, elapsed restore time, checksums, audit reports before/after and exact per-table counts. Compare DDL/indexes/constraints, IDs, financial aggregates and address/passenger/charter relationships. Document accepted differences and unresolved conflicts. Verify restored files and a representative receipt render.
6. Restrict access to the raw restored copy. Anonymize contacts, password/OTP/session/provider identifiers and free-text fields before application use while retaining relationship/financial reconciliation. Use separate staging secrets and sandbox providers/recipient allowlists.
7. Record restore evidence location, reviewer, date and successful isolated smoke verification. A backup file existing is insufficient proof of restoration. Keep PHP as authoritative writer and scheduler until later cutover.

## Production exit evidence register

| Gate | Required evidence | Status |
| --- | --- | --- |
| Deployed schema and data | Private audit, 15 successful DDL/index/count captures, drift review and anomaly dispositions | Awaiting database access/operator capture |
| Consumer inventory | Access-log review, deployed API origins, QR destinations, provider configuration and open checkout reconciliation | Source inventory complete; deployment verification open |
| Feature scope | Business owner records charter/saved-passenger retention and airport↔city-only scope | Preserve both; scope confirmation open |
| Reminder ownership | Enabled command(s), cadence/timezone, last success, final 1h/2h decision | Recommend 2h; production confirmation open |
| Hostinger runtime | Actual plan, supported selected Node version, production build/start/PORT/HTTPS, MySQL network/TLS grants and pool limits | Open |
| Storage and workers | Durable paths/permissions across restart/deploy, worker or cron execution, leases, limits and restart supervision | Open |
| Recovery | Encrypted DB/file backup checksums, isolated restore log, count/schema/financial reconciliation, reviewer | Open |

Phase 0 completes only when all open evidence is attached and conflicts have an explicit disposition. The prepared tools and source review do not satisfy live-environment gates.
