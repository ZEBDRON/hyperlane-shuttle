# HyperCore: shuttle models → NestJS backend phased tasks

> This checklist records the legacy rollout. The current HyperCore app uses the [fresh schema setup](../apps/hyper-core/README.md#3-initialize-an-empty-local-database-once). The earlier migration and baseline commands are available in Git history for legacy cutover work.

Target: `/Users/sebinalbert/repos/hyperlane-shuttle`
Sources: `/Users/sebinalbert/repos/hyperlane-ca/shuttle/sql/model.md` and `plan.md`.

Application: **HyperCore** (`apps/hyper-core`); Nx project name: **`hyper-core`**.
Framework: **NestJS on Node.js**, using a **modular monolith** with feature modules and Controller → Service → Repository → MySQL layers. This replaces the previous Next.js direction. Scope is the 15 shuttle models and their booking-related operations. Keep room for a separate deliveries module if the airline portal migration is included later; that migration remains in the whole-backend specification.

Verified repository state: NestJS 11 and `@nx/nest` 24.0.3 are installed; `apps/hyper-core` has the generated Nest bootstrap/controller/service/module. Its Nx project name and buildTarget references use `hyper-core`, its package name is `@hyperlane-shuttle/hyper-core`, and its debugger configuration uses `hyper-core`. The bootstrap currently uses `/api`, not `/api/v1`. Scaffolding is present; a successful build, database connection and migrated features have not been verified.

This file is a checklist, not an executed migration. Preserve the Angular booking/admin/driver apps, MySQL data, IDs and historical financial/contact snapshots. Do not create automated test files unless requested; use build/type checks and manual staging verification.

## Phase 0 — Inventory and decisions

Implementation and source findings: [Phase 0 report and operator runbook](phase-0/README.md). The read-only [audit collector](phase-0/audit.py) covers all 15 tables and [integrity checks](phase-0/integrity.sql). Production captures, policy/runtime confirmations and restoration remain unverified; checklist items stay open until evidence exists.

- [ ] Capture deployed MySQL/MariaDB version, `SHOW CREATE TABLE`, indexes, constraints, row counts and schema drift for all 15 shuttle tables. Do not rely only on PHP bootstrap definitions.
- [ ] Check duplicate routes, conflicting trip-time values, orphan records, inconsistent passenger totals, custom-point/address links and unmatched charter booking numbers.
- [ ] Inventory PHP/API consumers, QR links, Stripe sessions/webhooks, active reminder jobs and external integrations.
- [ ] Confirm whether both charter and saved-passenger features remain required; preserve their tables unless explicitly retired.
- [ ] Select the short reminder interval (1h or 2h) and document the active production schedule. Retain the 24h reminder.
- [ ] Confirm airport↔city is the full route scope before adopting two explicit endpoint FKs and a direction.
- [ ] Confirm Hostinger supports the selected Node/NestJS runtime, MySQL access, durable file storage and worker/scheduler execution.
- [ ] Create a staging database copy and database/file backups; verify restoration before any destructive migration.

**Exit:** real schema, feature scope, runtime and unresolved data conflicts are documented.

## Phase 1 — HyperCore naming and NestJS foundation

Implementation and validation status: [HyperCore foundation runbook](../apps/hyper-core/README.md). The dependency lockfile is refreshed. Local type checking, lint, production build, compiled API startup, repeat migration and worker smoke checks passed with a disposable MariaDB instance. Nx development serve is blocked in the sandbox by its readiness socket. Deployed staging connectivity and infrastructure verification remain open. Legacy mappings are gated by the deployed schema baseline in Phase 2, and feature modules are added as their behavior is implemented.

- [x] Install the NestJS/Nx integration and generate the application under `apps/hyper-core` (verified in the repository; do not regenerate it).
- [x] Align Nx/package naming: project name `hyper-core`, serve/build target references `hyper-core:build...`, package name `@hyperlane-shuttle/hyper-core`, and debugger configuration `hyper-core`. Existing app directory/output paths are retained; no old-name references were found in the workspace lockfile.
- [ ] Verify `@nx/*` versions against Nx 24.0.3 and NestJS 11, Node and TypeScript compatibility; do not mark scaffold presence as build success.
- [ ] Implement feature modules as their behavior is migrated under `apps/hyper-core/src/app/modules/`: `auth`, `accounts`, `locations`, `fleet`, `trips`, `bookings`, `payments`, `notifications` and `reporting`. Keep charter/passenger/address/promo behavior within the appropriate domain initially; extract modules only when useful.
- [x] Keep HTTP controllers responsible for request/response handling; use DTO validation pipes and authentication/role guards at the boundary, services for business rules and object authorization, and repositories for SQL. Controllers must not contain SQL or own transaction coordination.
- [x] Coordinate multi-repository work in application/domain services using one transaction-scoped database context. Do not let each repository silently create an independent transaction.
- [ ] Baseline explicit TypeORM legacy table mappings after the Phase 0 schema capture (see Phase 2). The `mysql2` connection, bounded pools, disabled schema synchronization and separate migration entry point are implemented.
- [x] Configure `/api/v1` in the existing bootstrap, global DTO validation, consistent JSON/errors, request IDs and structured redacted logging. Preserve the Nx ready signal where required.
- [x] Add centralized configuration validation, a placeholder-only `.env.example`, secret handling and graceful shutdown. Keep server credentials out of Angular builds and browser-safe libraries.
- [x] Share DTO types/enums through `libs/api-contracts`; enforce Nx dependency boundaries preventing Angular imports of ORM entities, repositories and server services.
- [ ] Standardize pagination, IDs as strings, integer-cent money at API boundaries and Vancouver service dates with explicit timezone handling. Apply private/no-store responses where customer data or live availability is involved.
- [x] Add session/CSRF/CORS and dependency-injected provider adapters. Configure health/readiness and OpenAPI documentation with production access controls.
- [ ] Define explicit booking, payment and trip state transitions; add idempotency for booking/checkout commands and provider events.
- [ ] Use a transactional outbox and durable background worker for notifications, reminders and reconciliation. Begin with MySQL-backed storage/leases; a worker may be another entry point in this project and does not require a microservice or Redis.
- [ ] Verify Nx development serve and staging startup in an environment with working readiness sockets and staging MySQL access. Local build/type checks, compiled start, migrations and worker checks passed. Database mutation targets have caching disabled.

**Exit:** `hyper-core` resolves as the Nx project, builds/starts and can reach staging MySQL without request/startup DDL; development/staging/production configuration and the PHP-to-environment mapping are documented and validated without leaking secrets; domain module boundaries and worker responsibilities are defined.

### Development, staging and production environments

- [x] Add `@nestjs/config` and a typed configuration/validation module shared by HTTP, worker and migration entry points. Parse booleans/numbers explicitly and fail startup for missing required configuration; never log resolved secrets.
- [x] Use `APP_ENV=development|staging|production` to select deployment settings. Use `NODE_ENV=development` locally and `NODE_ENV=production` for both staging and production optimized builds; do not use `NODE_ENV=staging`.
- [x] Create `apps/hyper-core/.env.example` as the committed, placeholder-only variable contract below. Create ignored `.env.development`, `.env.staging` and `.env.production` files only where file-based configuration is needed; real hosted secrets should be injected through Hostinger/CI environment settings.
- [x] Add ignore rules for real `.env`/`.env.*` files and explicitly allow `.env.example`. Ensure secrets are excluded from build assets, deployment archives, Nx cache inputs/outputs and logs; keep `.env.example` available for onboarding.
- [x] Define loading explicitly: inject `APP_ENV` before bootstrap; by default select exactly `apps/hyper-core/.env.${APP_ENV}` using a known absolute application path. No fallback to a different environment or PHP credentials. Externally supplied variables take precedence. Environment-only deployments can set `ENV_FILE_ENABLED=false` before launch. Ensure Nx automatic dotenv loading cannot inject unintended root/app files or credentials before Nest loads configuration.
- [x] Add documented local serve and staging/production start commands or Nx targets that set the selector consistently. `--configuration=staging` alone must not be assumed to select a Nest environment file. Use the same resolver for API, worker and migrations; never bake deployment credentials into a frontend or backend bundle.
- [ ] Provision separate development, staging and production databases/users, session secrets, URLs, allowed origins, Stripe accounts/modes and webhook secrets. Use anonymized data in staging/development and sandbox provider accounts or an explicit recipient allowlist.
- [ ] Development: local MySQL, localhost API/Angular origins, sandbox checkout, secure-cookie policy appropriate to local HTTP, debug logging with redaction and controlled worker execution.
- [ ] Staging: production build/runtime with separate database, HTTPS origins/cookies, Stripe test mode and controlled email/SMS/WhatsApp recipients. Verify schema migration, callback URLs, assets, worker recovery and deployment without contacting real customers.
- [ ] Production: production build/runtime, HTTPS-only API/cookies, exact live frontend origins, live provider credentials, verified callback/webhook URLs, restricted runtime DB user, durable assets/storage and redacted logs. Enable scheduler/webhook ownership only at the planned cutover.
- [ ] Map PHP configuration **keys**, not literal PHP files, into the contract. Read the effective environment-specific PHP configuration privately, resolve any inheritance differences, provision corresponding secrets directly into the destination environment, and rotate credentials as appropriate. Never execute/export a config file into client-visible JSON or commit migrated secret values.
- [ ] Validate DB TLS/port, session TTL, timeout units, `SMTP_ENCRYPTION` semantics (implicit TLS versus STARTTLS), service timezone, CORS list parsing and required provider settings. Do not assume Node SMTP options map directly from PHP option names.
- [x] Keep credentials separate from public settings: Stripe publishable/Google browser keys may be supplied through an explicit public-settings DTO with browser/API restrictions; Stripe secret, SMTP/Twilio/WhatsApp/session/DB credentials must remain server-only.
- [ ] Move PHP receipt path configuration to a deployed Node asset path; package the approved receipt/template assets rather than copy a PHP filesystem path unchanged. Keep application URLs distinct from legacy booking/payment-return URLs during compatibility migration.
- [x] Add a separate migration-secret contract for DDL credentials; inject it only into the migration job. The API/worker must not receive migration credentials merely because they share configuration code.
- [ ] Verify startup/configuration selection, DB connectivity, allowed origins, cookie/CSRF behavior and sandbox notifications manually in development/staging; verify production prerequisites without triggering real charges/messages. Document the selected environment and release identifier without exposing secret values.

#### PHP → HyperCore configuration mapping

| PHP configuration | HyperCore environment variables / action |
| --- | --- |
| `env` | `APP_ENV`; set `NODE_ENV` separately as above |
| `db_host`, `db_name`, `db_user`, `db_pass` | `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`; add explicit port/TLS/pool configuration |
| `base_url`, `shuttle_base_url`, optional `site_base_url` | Inventory existing URL meanings; map to `SITE_URL`, `LEGACY_SHUTTLE_URL`, `PUBLIC_API_URL` and frontend URLs rather than reuse one ambiguous base URL |
| `api_allowed_origins` | `CORS_ORIGINS` (validated comma-separated exact origins) |
| `stripe_secret_key`, `stripe_publishable_key`, `stripe_currency`, `stripe_payment_description` | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_CURRENCY`, `STRIPE_PAYMENT_DESCRIPTION` |
| `stripe_kiosk_webhook_secret` if provisioned | `STRIPE_WEBHOOK_SECRET_KIOSK` for the legacy endpoint during transition; add `STRIPE_WEBHOOK_SECRET` for the new endpoint. Distinct endpoint secrets must not be assumed interchangeable |
| `public_manual_payment_enabled` | `PUBLIC_MANUAL_PAYMENT_ENABLED` |
| `smtp_host`, `smtp_port`, `smtp_username`, `smtp_password`, `smtp_encryption`, `smtp_timeout` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_ENCRYPTION`, `SMTP_TIMEOUT_SECONDS` |
| `mail_from_email`, `mail_from_name` | `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` |
| `notification_email`, `booking_notification_email`, `booking_alert_phone`, `dispatch_phone` | `NOTIFICATION_EMAIL`, `BOOKING_NOTIFICATION_EMAIL`, `BOOKING_ALERT_PHONE`, `DISPATCH_PHONE`; verify actual recipients by environment |
| `twilio_account_sid`, `twilio_auth_token`, `twilio_from_number`, `twilio_messaging_service_sid` | Corresponding `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_MESSAGING_SERVICE_SID` |
| `sms_webhook_url` | `SMS_WEBHOOK_URL`; inspect/port the existing fallback payload contract before enabling |
| `whatsapp_enabled`, `whatsapp_graph_version`, `whatsapp_phone_number_id`, `whatsapp_access_token`, `whatsapp_template_name`, `whatsapp_template_language` | Corresponding `WHATSAPP_*` variables; preserve template/version/language deliberately, with credentials isolated by environment |
| `otp_preferred_channel` | `OTP_PREFERRED_CHANNEL`; add explicit expiry/attempt/request limits |
| `google_places_api_key` | `GOOGLE_PLACES_BROWSER_KEY`; restrict referrers/APIs and publish only the intended browser key |
| `paid_booking_receipt_pdf` | `RECEIPT_ASSET_PATH`; replace legacy absolute path with the packaged Node asset location |
| `SHUTTLE_TIMEZONE` constant | `SERVICE_TIMEZONE=America/Vancouver` |
| PHP session/cron behavior | Add explicit `SESSION_*`, job ownership/lease and reminder settings; these have no one-to-one PHP secret to copy |

#### Planned `apps/hyper-core/.env.example`

Blank values below are intentional placeholders. Validate required fields based on enabled integrations; `.env.example` is not a runnable production configuration. The real `.env.<environment>` files share this variable contract but never share credentials.

```dotenv
APP_ENV=development
NODE_ENV=development
PORT=3000
PUBLIC_API_URL=http://localhost:3000
SITE_URL=http://localhost:8000
LEGACY_SHUTTLE_URL=http://localhost:8000/shuttle
BOOKING_APP_URL=http://localhost:4200
ADMIN_APP_URL=http://localhost:4201
DRIVER_APP_URL=http://localhost:4202
CORS_ORIGINS=http://localhost:4200,http://localhost:4201,http://localhost:4202
SERVICE_TIMEZONE=America/Vancouver
LOG_LEVEL=debug
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=hyperlane_development
DB_USER=
DB_PASSWORD=
DB_TLS_ENABLED=false
DB_TLS_CA_PATH=
DB_POOL_MAX=10
DB_SYNCHRONIZE=false
SESSION_SECRET=
SESSION_COOKIE_NAME=hyper_core_session
KIOSK_SESSION_COOKIE_NAME=hyper_core_kiosk
SESSION_COOKIE_SECURE=false
SESSION_COOKIE_SAME_SITE=lax
SESSION_TTL_SECONDS=28800
OTP_PREFERRED_CHANNEL=phone
OTP_TTL_SECONDS=300
OTP_MAX_ATTEMPTS=5
STRIPE_SECRET_KEY=
STRIPE_PUBLISHABLE_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_WEBHOOK_SECRET_KIOSK=
STRIPE_CURRENCY=cad
STRIPE_PAYMENT_DESCRIPTION=Hyperlane shuttle booking
PUBLIC_MANUAL_PAYMENT_ENABLED=false
SMTP_HOST=
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_ENCRYPTION=starttls
SMTP_TIMEOUT_SECONDS=20
MAIL_FROM_EMAIL=
MAIL_FROM_NAME=Hyperlane
NOTIFICATION_EMAIL=
BOOKING_NOTIFICATION_EMAIL=
BOOKING_ALERT_PHONE=
DISPATCH_PHONE=
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_FROM_NUMBER=
TWILIO_MESSAGING_SERVICE_SID=
SMS_WEBHOOK_URL=
WHATSAPP_ENABLED=false
WHATSAPP_GRAPH_VERSION=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_TEMPLATE_NAME=
WHATSAPP_TEMPLATE_LANGUAGE=en_US
GOOGLE_PLACES_BROWSER_KEY=
RECEIPT_ASSET_PATH=
WORKER_ENABLED=false
REMINDERS_ENABLED=false
REMINDER_SHORT_INTERVAL_MINUTES=120
NOTIFICATION_SANDBOX_MODE=true
NOTIFICATION_ALLOWED_EMAILS=
NOTIFICATION_ALLOWED_PHONES=
```

`NOTIFICATION_SANDBOX_MODE`/recipient restrictions must be implemented and enforced by provider adapters, not merely declared. The 120-minute reminder is provisional until Phase 0 confirms the active policy. Set `SESSION_COOKIE_SECURE=true`, appropriate public HTTPS URLs and `LOG_LEVEL=info` in staging/production. Enable live credentials/delivery and jobs only in their designated environment after ownership handover. Keep `DB_SYNCHRONIZE=false` everywhere. Additional rate-limit, lease and storage values must be added to this contract when those components are implemented.

### Target structure and command checklist

```text
apps/hyper-core/src/
  main.ts
  worker.ts                      # planned background entry point
  app/
    app.module.ts
    modules/
      auth/ accounts/ locations/ fleet/ trips/
      bookings/ payments/ notifications/ reporting/
    shared/
      database/ configuration/ logging/
libs/api-contracts/               # browser-safe contract types
```

With project naming aligned, verify `npx nx show project hyper-core`, `npx nx serve hyper-core` and `npx nx build hyper-core --configuration=production`. These commands are checklist instructions, not recorded successful executions. Keep one backend deployment plus a worker where supported; avoid microservices, full CQRS and event sourcing for the initial migration.

## Phase 2 — Baseline all models and introduce controlled migrations

See the [baseline and compatibility runbook](phase-2/README.md). Mappings use the observed local schema. Staging acceptance and rollout of the PHP compatibility patch remain open.

- [x] Map `shuttle_users`, `shuttle_user_addresses`, `shuttle_airports`, `shuttle_cities`, `shuttle_pickup_points` and `shuttle_routes` to their existing table names and keys.
- [x] Map `shuttle_vehicles`, `shuttle_trips`, `shuttle_promo_codes`, `shuttle_bookings` and `shuttle_private_charter_bookings`.
- [x] Map `shuttle_booking_passengers`, `shuttle_saved_passengers`, `shuttle_payments` and `shuttle_messages`.
- [x] Preserve nullable FKs, enum values and historical decimal amounts when baselining; model existing BIGINT address IDs safely.
- [x] Record logical references separately from enforced FKs: route endpoint pairs and booking promo text currently lack FKs.
- [x] Provide a read-only baseline command and row-count/reconciliation report. Keep additive infrastructure migrations separate.
- [ ] Capture the staging baseline and verify reconciliation before and after the additive migration.
- [x] Separate runtime DML credentials from migration DDL credentials. Run migrations once under a deployment lock.
- [ ] Apply and smoke-test the prepared PHP patch that removes request-time DDL, repairs, sample seeding and automatic admin resets. Node startup has schema synchronization and migrations disabled.
- [ ] Establish a compatibility window: keep old columns and support old/new reads while PHP still depends on them. Do not run incompatible PHP repair code against optimized tables.

**Exit:** all 15 tables have mapped models and a reproducible baseline with no historical data loss.

## Phase 3 — Catalog, routes, fleet and departure-time optimization

See the [Phase 3 runbook](phase-3/README.md) for API and migration details. Local implementation and disposable MariaDB checks passed. Staging rollout and the deployed route-scope decision remain open.

- [x] Migrate airport, city, standard-stop, route and vehicle read/admin operations, preserving active/default flags and role permissions.
- [x] Add stored route projections and airport/city FKs for airport↔city routes. Preserve same-type routes with typed endpoints and review deployed scope before enforcing the narrower model.
- [x] Review duplicate directed routes before a uniqueness constraint. Repoint dependent trips/charters only where equivalence is proven; preserve public IDs or an explicit mapping.
- [ ] Apply and smoke-test the prepared PHP compatibility patch for normalized route selection, kiosk catalog and charter lookup. Admin route ID filters remain valid.
- [x] Enforce exactly one standard-stop owner: airport or city. Keep PHP checkout endpoint validation and provide the transaction-scoped validator for the future HyperCore booking writer.
- [x] Reconcile `departure_time`, `departure_minutes` and `departure_time_text`; choose `trip_date` + `departure_time` as canonical storage. Format display time in code.
- [ ] Verify availability, trip edits, manifests, receipts, notifications and reminders against canonical time after applying the PHP compatibility patch. Keep old fields until Phase 10.
- [ ] Check deployed `bus_id` and `shuttle_buses`; map any live assignments to vehicles before rollout. Local schema has neither, and the PHP patch removes admin bus writes.
- [x] Retain `cities.airport_id` until airport grouping has been replaced or confirmed as a meaningful home-airport relationship.
- [x] Keep vehicle capacity and active status, trip status and unpublishing behavior; do not collapse fields merely because both influence availability.

**Exit:** route endpoints have valid references and every service reads one canonical departure time.

## Phase 4 — Users, sessions and access control

- [ ] Port registration, password authentication, phone/email OTP, verification, logout and own profile/password updates.
- [ ] Verify existing PHP password hashes, including bcrypt `$2y$`, using a vetted compatible implementation; migrate hashes only after successful verification.
- [ ] Use server-side sessions persisted outside process memory; rotate IDs on login, revoke on logout/disable and require re-login at PHP→Node cutover.
- [ ] Add exact-origin credentialed CORS, HttpOnly/Secure cookies and CSRF validation for browser mutations. Configure Angular to send credentials and the CSRF header to the API.
- [ ] Reload active status/permissions and enforce ownership in every service, including receipts, exports and passenger operations.
- [ ] Preserve customer/hotel/corporate ownership, staff read-only/edit roles and assigned-driver access. Do not infer company-wide or airport tenancy from account labels.
- [ ] Store new OTP challenges securely with expiry, throttling and atomic single use; never return authentication fields in API DTOs.
- [ ] Preserve `account_type`, verification flags and booking contact snapshots until their business meaning has been resolved; do not delete them as apparent duplicates.

**Exit:** each Angular app can authenticate and access only its permitted bookings/operations.

## Phase 5 — Booking, address and passenger optimization

See the [Phases 5–6 runbook](phase-5-6/README.md). Booking writes default to disabled pending legacy writer cutover.

- [x] Port quotes/create/list/detail/dashboard, booking edits and rescheduling, passenger edits/check-in and saved-passenger CRUD.
- [x] Backfill each custom `pickup_address_id`/`dropoff_address_id` from private pickup-point wrappers; resolve conflicting direct/indirect IDs before proceeding.
- [x] Read custom address snapshots directly. Store either a standard point ID or a custom address ID per side for scheduled bookings; preserve charter-specific handling.
- [ ] Apply and smoke-test the prepared PHP compatibility patch for admin, driver, receipt, notification and API reads. Retain wrappers until every consumer has switched.
- [x] Preserve address snapshot ownership, BC/city validation and optional Places/manual-entry support. Do not mutate another booking's historical snapshot.
- [x] Keep booker contact separate from traveller identity and saved traveller profiles. Do not merge the three merely to reduce tables.
- [x] Reconcile adult + child + infant counts with `passenger_total`; choose a generated total only if the deployed engine and all writers support it. Otherwise retain a consistently maintained total.
- [ ] Remove the legacy attendance enum value after PHP booking and kiosk writers retire. The migration backfills it to `pending`, which HyperCore uses for new passengers.
- [ ] Connect Phase 7 kiosk checkout to the transactional reservation logic. HyperCore customer/staff creation, reschedule and reactivation already lock affected trips and reject capacity conflicts.
- [x] Keep booking/price/contact snapshots, safety agreement and separate booking/payment statuses. Do not recalculate historical totals from current fares or profiles.
- [x] Add conflict detection for concurrent edits and validate allowed state transitions; dispatch corrections require explicit authorization/audit.

**Exit:** one address reference path per booking side, consistent seat totals and working manifests without private stop wrappers.

## Phase 6 — Charters and promotions

- [x] Keep `shuttle_private_charter_bookings` while charters are offered; add/backfill `booking_id` using unique booking numbers and verify no orphan/duplicate extension rows.
- [ ] Apply the separate charter primary-key migration after all readers and writers switch. HyperCore reads by `booking_id` with a legacy fallback and both current writer implementations populate the key after the PHP patch.
- [x] Preserve requested departure, route, addresses, four-passenger limit and existing city-based charter pricing; define amendments separately from scheduled rescheduling.
- [x] Port promo eligibility/discount calculations with active/expiry/usage limits and correct tax rounding.
- [x] Keep historical promo text/discount amounts. Add a nullable promo FK only if stable catalog linkage is needed; do not introduce it purely for normalization.
- [x] Maintain/reconcile `used_count` transactionally across creation, cancellation/rejection and reactivation. Prevent double release or limit bypass.

**Exit:** charter history remains accessible by existing references and promo usage/totals reconcile.

## Phase 7 — Payments, receipts and kiosk

See the [Phase 7 runbook](phase-7/README.md). Local verification used simulated Stripe and disposable MariaDB. Staging Stripe and kiosk rollout remain open.

- [x] Keep `shuttle_payments` as one booking→many attempts/history; do not add a one-payment-per-booking constraint without proving the business rule.
- [x] Define booking payment fields as a maintained summary or switch all consumers to a canonical payment projection; retain old fields until that switch is complete.
- [x] Map Stripe session/intent identifiers to exact payment attempts before relocating them. Stop updating every attempt solely by booking ID.
- [x] Port checkout creation/reconciliation with persisted idempotency keys; verify provider amount, currency, session/reference/metadata and actual payment state.
- [x] Implement a signed Stripe webhook controller with Nest raw-body support enabled; verify the signature against the original raw bytes before acting on the event; persist event receipt/processing state and handle retries/out-of-order events.
- [ ] Apply and verify the prepared PHP return patch on staging. HyperCore verifies the provider session and audits late payments without reopening cancelled bookings.
- [x] Preserve historical receipt totals and tax; authorize HTML/PDF receipt access and package rendering assets for the actual Node hosting runtime.
- [x] Port kiosk schedule/quote/checkout/resume/reset with isolated sessions, YXT/destination restrictions and shared inventory services.
- [x] Preserve shared-device privacy, idle/reset behavior and recoverable holds. Browser cancellation/reset alone must not free a possibly paid reservation.
- [x] Preserve free/manual/invoice distinctions and explicit manual-payment enablement. An admin payment flag does not execute a Stripe refund.

- [ ] Complete Stripe test-mode and managed kiosk smoke checks on the deployed staging environment.

**Exit:** verified, repeat-safe checkout and receipts work for public, kiosk and charter flows.

## Phase 8 — Messages, reminders and background work

See the [Phase 8 runbook](phase-8/README.md). Local verification used mocked providers and disposable MariaDB. Provider and scheduler cutover checks remain open.

- [x] Port dispatch message targeting/history and email/SMS/WhatsApp adapters; retain `shuttle_messages` for existing group-send history.
- [ ] Repeat the local field review against deployed data after the compatibility window. Retain both fields for now.
- [x] Run essential delivery/reconciliation work through a transactional outbox and independently invoked worker/CLI. Persist business changes and outbox records in one transaction; do not send providers inline as a substitute for durable work.
- [x] Add only infrastructure storage justified by durable sessions, webhook processing, idempotency and reliable delivery; do not create a generic table per event type.
- [ ] Consolidate reminder execution to 24h plus the selected 1h/2h interval, preserve already-sent history and recompute schedules after rescheduling.
- [ ] Disable the PHP jobs at cutover and verify one scheduler owner. Leases, bounded retries, restart recovery, cancellation checks and missed-run handling are implemented.
- [x] Schedule hold expiry/provider reconciliation separately from GET availability side effects; never expire an unsettled payment blindly.
- [x] Treat delivery as retryable with deduplication; do not claim exactly-once email/SMS delivery.

**Exit:** restart-safe reminders/payments cleanup and no duplicate PHP/Node job ownership.

## Phase 9 — Query performance and integrity review

See the [Phase 9 runbook](phase-9/README.md) for observed plans, integrity changes and staging checks.

- [x] Collect representative dashboard, schedule, driver and reminder query plans before and after changes; record actual results rather than assumed speedups.
- [x] Evaluate existing indexes before adding `trips(route_id,active,status,trip_date,departure_time)`, `trips(driver_id,trip_date)`, `bookings(user_id,created_at)` and `bookings(trip_id,status)`.
- [x] Use range date filters, normalized comparisons and bounded pagination; avoid functions on common indexed filters, `SELECT *` responses and per-booking query loops.
- [ ] Size deployed DB pools across all API/worker instances. Bounded connection queues and deadlock retry are implemented.
- [ ] Apply and verify the opt-in integrity migration in staging. It passed disposable checks for ownership/service-mode and restricts user/trip deletes that would erase booking history.
- [x] Preserve necessary child cleanup semantics; do not blanket-remove every cascade or FK.
- [x] Confirm no performance cleanup removes account/price/address snapshots, charter details, attendance, payment history or required messaging functionality.

**Exit:** valid constraints, query-plan evidence and reconciled data without unnecessary indexes/relationships.

## Phase 10 — Cutover, retirement and documentation

See the [Phase 10 runbook](phase-10/README.md) for the release commands, staging acceptance checks, writer handoff and rollback procedure.

- [ ] Deploy `hyper-core` as a running NestJS Node application on Hostinger, independently from Angular static builds. Package the verified compiled entry point, runtime dependencies and assets; use a production Node start command rather than `nx serve`.
- [ ] Verify Nx monorepo build root, app-specific output/start commands, runtime dependencies/assets, `PORT`, HTTPS, health/readiness checks and persistent storage.
- [x] Connect booking/admin/driver client code to the HyperCore REST contract.
- [ ] Verify all deployed clients against staging and adapt old PHP API routes only where actual consumers require compatibility.
- [ ] Manually review authorized/unauthorized access, public/kiosk/charter booking, competing last-seat requests, edit conflicts, payments, receipts, dispatch, manifests and reminders using staging/sandbox recipients.
- [ ] Assign one authoritative writer per workflow. Cut over legacy public/kiosk creation together unless PHP and Node share the same reservation/locking protocol; do not dual-write bookings/payments.
- [ ] Drain/reconcile pending PHP-created Stripe sessions and transfer webhook/job ownership before disabling old handlers.
- [ ] Keep additive schema and old fields during the rollback window; rollback routing/writer/job ownership together without overwriting newly paid bookings with stale backups.
- [ ] After reconciliation and rollback expiry, drop duplicate time fields, legacy bus dependency, migrated private point wrappers/link, old charter linkage and the unused reminder flag/job.
- [ ] Drop optional fields/tables only after an explicit feature retirement and archival decision. No active shuttle table is currently proven needless.

**Done:** all 15 models are accounted for, booking-related operations use the optimized model, historical records reconcile, and PHP is no longer required for the migrated shuttle workflows.

## References

Use the existing scaffold and the workspace-compatible [Nx NestJS integration](https://nx.dev/docs/technologies/node/nest/introduction). NestJS implementation references: [modules](https://docs.nestjs.com/modules), [validation](https://docs.nestjs.com/techniques/validation), [database integration](https://docs.nestjs.com/techniques/database), and [raw-body handling for webhooks](https://docs.nestjs.com/faq/raw-body). Hosting/runtime details must be verified against the actual Hostinger plan during implementation.
