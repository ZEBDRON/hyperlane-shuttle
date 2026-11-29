# HyperCore

HyperCore (`apps/hyper-core`, Nx project `hyper-core`) is the NestJS backend for Hyperlane's shuttle booking, admin and driver applications. It will gradually replace the legacy PHP backend while preserving existing bookings, payments and customer history.

The app is a modular monolith backed by MySQL/MariaDB. Controllers handle HTTP, services own business rules, and repositories handle SQL. Add feature modules when their behavior is implemented.

The 12 shuttle table mappings live in `src/app/modules/<feature>/*.entity.ts` and are registered in [DatabaseModule](src/app/shared/database/database.module.ts). [database/schema.sql](database/schema.sql) defines the initial MariaDB schema, including the infrastructure tables used by sessions, auth, payments and the worker. When changing the schema, update the SQL, the affected entity mappings and any affected raw queries. Apply the corresponding DDL separately to any existing database that needs to retain its data.

## Start with an empty database

Create a separate empty database for the new app and set `DB_NAME=hyperlane_core` in the selected Hyper Core environment file. Do not point the fresh installation at the PHP database you intend to migrate later.

```sql
CREATE DATABASE hyperlane_core CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
```

Start Hyper Core normally:

```sh
node apps/hyper-core/scripts/run.cjs serve development
```

On startup, the API and worker initialize an empty database from `database/schema.sql` before serving requests or processing jobs. All business and infrastructure tables are created, including authentication and sessions. Webpack packages the baseline at `dist/database/schema.sql`; deploy that file with the API and worker bundles. The database account needs permission to create tables, indexes and constraints.

A connection-scoped database lock prevents simultaneous initialization by multiple processes. Subsequent starts check that every baseline table exists and leave existing tables and data unchanged. This is fresh-install initialization, not automatic field synchronization: later column/index changes still require explicit migrations. Existing partial or legacy schemas stop startup with the missing-table list. If a fresh baseline fails halfway, inspect the error and recreate that disposable database before retrying; DDL is not rolled back as one transaction.

No accounts, trips or sample data are seeded. Create or import an admin identity and its matching `shuttle_admins` row before signing in. Legacy data can be migrated table by table later, preserving IDs and foreign-key relationships.

## What works today

The current code provides the backend foundation:

- Environment validation and database connection configuration.
- Health endpoints under `/api/v1`, request IDs and sanitized JSON errors.
- Persistent session configuration, CSRF tokens and exact-origin CORS.
- A separate outbox worker entry point.
- A notification provider with SMTP, Twilio and WhatsApp transports and a sandbox recipient allowlist.

HyperCore provides authentication, catalog, booking, payment, receipt and kiosk APIs. Production use depends on the staging verification and writer cutover gates. The worker supports dispatch notices, reminders and payment reconciliation.

## Adding a trip

In the admin app, open **Trips → Add trip**. Choose the From and To locations, service date and departure time, then enter the fare. The destination selector offers locations of the opposite type. Assign a driver and vehicle when available. There is no Routes screen or separate route setup. Airports, cities and standard pickup points are managed under **Locations**. An open future trip accepts bookings before a driver or vehicle is assigned, without a trip-level seat limit. When a vehicle is assigned, it must be active and its passenger capacity limits availability.

Trip locations live directly on `shuttle_trips`. Only `from_location_id` and `to_location_id` define the trip endpoints; both reference `shuttle_locations.id`. Location types, city and direction are derived when queried. Trip endpoints cannot change after bookings are attached.

The admin trips create/update API takes only `from_location_id` and `to_location_id` for the endpoints; endpoint types are looked up and validated by the server. Public schedules use `/api/v1/catalog/trips?from_location_id=1&to_location_id=9&trip_date=2030-11-15`. The routes catalog endpoint has been removed. Admin booking filters now use `cityId`; trip catalog filters use `city_id`.

## Unified locations and database upgrade

`shuttle_locations` stores both airports and cities using `type` (`airport` or `city`), `name` and `active`. Airport/city relationships are derived from trips. There are no separate `shuttle_airports`, `shuttle_cities` or `shuttle_routes` tables in the fresh schema. `code` and `region_name` are removed.

Trips reference unified location IDs through `from_location_id` and `to_location_id`. Database foreign keys enforce location existence and a CHECK rejects identical endpoints. Application validation requires one airport and one city; location types cannot be changed through the app. Pickup points store a single `location_id`; the stop API uses `location_id` with `point_type`. Trip endpoint types, `city_id` and `direction` are read-only SQL aliases derived by joining both locations, preserving existing display and filter responses without storing redundant trip columns.

The admin and booking apps load `/api/v1/catalog/locations`. Airport/city tabs and selectors keep their current mobile layout. `/catalog/airports` and `/catalog/cities` remain filtered aliases over the same table, including their admin write endpoints. `/admin/catalog/locations` also supports creating/updating locations with `type`, `name` and `active`. Location type cannot change after creation. New airports get a default pickup point automatically.

For an existing database, back it up and stop **all writers**, including the API, worker and legacy PHP applications. Apply these migrations **in this order** before starting the updated apps:

```sh
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-trip-locations.sql
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-location-fields.sql
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-merge-locations.sql
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-rename-location-endpoints.sql
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-remove-private-charters.sql
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-cleanup-booking-columns.sql
mariadb --host=YOUR_HOST --user=YOUR_USER --password YOUR_DATABASE < apps/hyper-core/database/migrations/20261115-remove-airport-id.sql
```

The migrations require the current legacy schema, including `shuttle_private_charter_bookings.booking_id`. The trip migration derives locations from the legacy route endpoint fields (`from_type`, `from_id`, `to_type`, `to_id`); generated route `airport_id`/`city_id` columns are not required. It discovers existing route foreign-key names and tolerates a missing route/date index, preserving locations and disabled-route visibility before dropping routes. The field migration preserves the former YXT kiosk selection through the Kitimat/Prince Rupert cities' airport association, then removes codes and regions. Conflicting kiosk associations or duplicate YXT airports stop that migration for review.

The [endpoint rename migration](database/migrations/20261115-rename-location-endpoints.sql) changes `from_id`/`to_id` to `from_location_id`/`to_location_id` on trips and charter history while preserving the location type foreign keys and generated projections. Apply it after the merge and before retiring charter details; it is also safe to re-run.

The [merge migration](database/migrations/20261115-merge-locations.sql) keeps airport IDs and offsets city IDs above the highest airport ID, so overlapping old IDs remain distinct. It remaps trips, standard and custom pickup-point associations, charter history, and city airport associations. Older schemas without `chk_shuttle_standard_stop_owner` are supported; the replacement ownership check is installed during pickup-point conversion. Trip, pickup-point and booking IDs stay unchanged. Old airport/city tables are dropped only after replacement foreign keys are installed. Clear/reload open booking and admin forms after the upgrade because their cached city IDs are stale.

MariaDB DDL commits implicitly. The merge saves a transactional remapping checkpoint in `hyper_core_location_merge_state` so a retry cannot offset city IDs twice. It removes that temporary table on completion. The merge detects endpoint column names independently on trips and charters, so it can resume even if the endpoint rename ran after a partial merge. After a failure, keep writers stopped, fix the reported issue and re-run the migration; do not delete the checkpoint or use `--force`. Legacy PHP clients are incompatible with the merged schema and must stay stopped. Fresh databases use [schema.sql](database/schema.sql) directly.

Kiosk trips remain limited to Kitimat and Prince Rupert and the airport associated with each city. Configure that association under **Locations → Cities**. Pricing, standard stop validation, custom city addresses and modification rules use the unified IDs.

Regression tests run with `node --test apps/hyper-core/tests/*.test.cjs apps/admin/tests/*.test.cjs`. The migration test uses a disposable local MariaDB data directory with no network listener; it skips when MariaDB binaries are unavailable.

## Private charter retirement

Only scheduled shuttle bookings are supported. The private charter table, entity, amendment endpoint, admin service selectors, detail joins and receipt fields have been removed. Fresh databases do not create `shuttle_private_charter_bookings` and have no booking `service_mode` column. The API retains `serviceMode: "shuttle"` as a compatibility value.

After the location merge and endpoint rename succeed, back up the database and apply [20261115-remove-private-charters.sql](database/migrations/20261115-remove-private-charters.sql) with writers stopped. It refuses to run while legacy location tables or a merge checkpoint remain, then drops the charter detail table. This permanently removes its departure/address details. Existing parent rows in `shuttle_bookings`, passengers and payment records are retained. Retired charter bookings have no `trip_id`; trip-based joins and write guards exclude them from account/admin lists, detail APIs, receipts and booking edits. The final booking-column cleanup removes their old service marker while preserving these rows.

The older location migrations retain charter handling solely to upgrade legacy databases before the final removal. They do not enable charter functionality in the app. The endpoint rename migration also supports databases where the charter table has already been removed.

## Booking column cleanup

Apply [20261115-cleanup-booking-columns.sql](database/migrations/20261115-cleanup-booking-columns.sql) after private charter retirement and before restarting the updated backend. It removes only `shuttle_bookings.alt_phone`, `shuttle_bookings.address` and `shuttle_bookings.service_mode`, including checks/indexes that depend on the retired columns. It is safe to re-run. A backup is required because the old alternative phone and generic address values are discarded.

User-profile `alt_phone`/`address`, pickup-point addresses and custom pickup/drop-off address references remain unchanged. Parent bookings and payments remain intact. A retired service row linked to a trip stops the migration for review rather than allowing it to appear as a shuttle booking. Normal archived charter rows keep their NULL `trip_id` and remain excluded from application queries.

The booking API continues to accept/return `serviceMode: "shuttle"` for compatibility, but the value is constant and is not stored in the database. The optional admin `serviceMode=shuttle` filter is accepted as a compatibility parameter. Booking creation, cancellation and edits no longer query a service-mode column.

## Authentication tables

The authentication flow uses four infrastructure tables. Each stores a different part of the login lifecycle.

| Table | Purpose | Actions performed |
| --- | --- | --- |
| `hyper_core_sessions` | Stores browser sessions, including the CSRF token, signed-in user ID, and authentication version. | Creates an anonymous session when requesting a CSRF token, regenerates the session after login or a password change, reads it on later requests, and destroys it on logout. Kiosk sessions use a separate cookie and store instance backed by this same table. |
| `hyper_core_auth_accounts` | Stores an account revision used to invalidate existing sessions when account access changes. | Reads the revision when loading an account. Inserts or updates it when an admin disables or re-enables the account, preventing older sessions from becoming valid again after reactivation. |
| `hyper_core_otp_challenges` | Stores pending OTP challenges with a hashed proof, contact and browser-session hashes, expiry, and remaining verification attempts. | Creates or replaces a challenge when requesting or resending a code. Checks the proof, expiry, contact, and browser session during verification. Decrements remaining attempts for incorrect codes. Deletes challenges after successful verification, cancellation, failed delivery, password changes, or account activation changes. |
| `hyper_core_auth_limits` | Stores rate-limit counters keyed by operation and hashed IP address or account/contact identity. | Creates, increments, and checks counters during password login, registration, OTP requests, OTP verification, and password changes. Expired counters reset on the next attempt. Registration also uses a phone-identity row to serialize duplicate-phone checks. |

The OTP table is now named `hyper_core_otp_challenges`. For an existing database, stop API/worker writers, take a backup and apply [20261117-rename-otp-challenges.sql](database/migrations/20261117-rename-otp-challenges.sql) before starting the updated backend:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261117-rename-otp-challenges.sql;
```

The rename preserves pending codes' hashed proofs, browser/contact bindings, expiry, attempt counters and indexes. Re-running the migration is safe when only the new table exists. If both names exist, it stops for review rather than discarding or merging pending codes; if neither exists, initialize the auth schema first. Fresh installs use the new name in `schema.sql`. The original `20261112-login-auth.sql` remains a historical migration that creates the old name; when upgrading through it, apply the rename afterward.

These tables are actively used by [AuthService](src/app/modules/auth/auth.service.ts) and the [session middleware](src/main.ts). Keep all four in the current schema.

Expired challenge and rate-limit rows are cleaned up opportunistically during rate-limit checks. Each check has a 1-in-64 chance of deleting up to 500 expired rows from each table. OTP verification checks expiry directly, so expired codes are rejected even before cleanup runs.

## Run HyperCore on your Mac

Run these commands from the repository root. HyperCore uses your local MariaDB database and listens on port 3000.

### 1. Start MariaDB and install dependencies

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
brew services start mariadb
npm install
```

Use an initialized HyperCore database or create a new one in step 3.

### 2. Check the development settings

Keep your existing `apps/hyper-core/.env.development`. Only create it from the example if it is missing.

```sh
if [ ! -f apps/hyper-core/.env.development ]; then
  (umask 077; cp apps/hyper-core/.env.example apps/hyper-core/.env.development)
fi
```

Check `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `SESSION_SECRET`, and `CORS_ORIGINS`. The launcher supplies the environment selectors. Configuration defaults provide port 3000, database port 3306, and development cookies over HTTP. Schema synchronization, booking writes, workers, and reminders default to disabled. The environment templates contain settings consumed by HyperCore and omit redundant defaults.

OTP delivery uses the Twilio or SMTP settings migrated from PHP and sends to the eligible account's contact when sign-in is requested. Login attempts and resends are rate-limited. Background notifications use the separate sandbox recipient policy.

### 3. Initialize an empty local database once

Run from the repository root. Use a new database name and a local MariaDB account with schema creation permissions. Update `DB_NAME` to match and give your runtime account access.

```sh
mariadb -u root -p -e 'CREATE DATABASE hypercore_local CHARACTER SET utf8mb4'
mariadb -u root -p hypercore_local < apps/hyper-core/database/schema.sql
```

The schema creates empty tables. Add development catalog data and test accounts for end-to-end workflows. For a populated database, preserve its data and verify compatibility separately before pointing HyperCore at it.

### 4. Start HyperCore

```sh
npm run hyper-core:dev
```

The launcher loads `apps/hyper-core/.env.development` and rebuilds on edits. To run the compiled app, use `npm run hyper-core:build` followed by `node apps/hyper-core/scripts/run.cjs start development`.

### 5. Verify the API and open the frontend

In a second terminal:

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
curl -fsS http://localhost:3000/api/v1/health/live
curl -fsS http://localhost:3000/api/v1/health/ready
curl -fsS 'http://localhost:3000/api/v1/catalog/airports?page=1&pageSize=10'
```

Run each Angular app in its own terminal from the repository root.

| App | Command | Browser URL |
| --- | --- | --- |
| Booking | `npx nx serve booking` | [localhost:4200](http://localhost:4200) |
| Admin | `npx nx serve admin` | [localhost:4201](http://localhost:4201) |
| Driver | `npx nx serve driver` | [localhost:4202](http://localhost:4202) |

The three apps call `http://localhost:3000/api/v1` directly. Open them using `localhost` so their origins match the configured CORS allowlist.

| Symptom | What to check |
| --- | --- |
| The browser still calls port 4200 for an API request | Restart the Angular dev server and refresh. |
| Port 3000 refuses connections | Start HyperCore and check `logs/hyper-core.log`. |
| `health/ready` fails | Check MariaDB and the runtime database settings. |
| Startup logs `session_store_schema_check_failed` with `ER_NO_SUCH_TABLE` | Check `DB_NAME` and use the fresh database setup in step 3. HyperCore checks the session table before opening its HTTP port. |

For deployment, set the API's HTTPS URL in each app's [Angular environment file](../../README.md#angular-environments) before building and list the frontend origins in `CORS_ORIGINS`. The default `SameSite=Lax` cookie expects the frontend and API to share a site.

For a file-based staging deployment, copy [`.env.staging.example`](.env.staging.example) to `.env.staging` and fill in the staging database credentials and session secret. Host environment variables can override the selected file. A configured Stripe secret key enables card checkout; configure the endpoint webhook secret to receive verified payment events.

The staging admin origin is `https://admin-staging.hyperlane.ca`. Set `ADMIN_APP_URL` to this origin and include it in `CORS_ORIGINS`, preserving the booking and driver origins. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for the Web OAuth client whose registered redirect URI is `https://admin-staging.hyperlane.ca/auth/callback`.

The staging template assumes one trusted HTTPS reverse proxy (`TRUST_PROXY_HOPS=1`). Match that value to the actual API proxy chain and keep the Node port private so clients cannot spoof forwarded headers. The proxy must forward the original HTTPS protocol; otherwise Express will not issue secure session cookies and sign-in will fail. Keep `SESSION_COOKIE_SECURE=true` and `SESSION_COOKIE_SAME_SITE=lax` for these HTTPS hosts on `hyperlane.ca`; cookies remain scoped to the API host.

Use the [VPS staging deployment](#deploy-hyper-core-to-a-hostinger-vps) to publish and restart the staging API and worker. The Angular admin deployment runs separately.

## Passenger booking cancellation

`POST /api/v1/bookings/:id/cancel` cancels a booking owned by the signed-in customer, hotel, or corporate account. Send the session cookie and `X-CSRF-Token` header, with the latest booking revision from `GET /api/v1/bookings/:id`.

```json
{
  "revision": 2,
  "reason": "Travel plans changed"
}
```

The reason is optional. Pending-payment, pending-confirmation, and confirmed bookings can be cancelled before departure. The operation releases the reservation, reconciles promotion usage, records an audit entry, and queues a cancellation notice when notifications are enabled. Repeating a completed cancellation returns the cancelled state.

Open card checkout sessions are verified and expired before releasing the reservation. In-flight or unresolved card payments require retry or reconciliation. Payments already made are retained for dispatch to review for a refund. The response includes `refundReviewRequired` for paid bookings. Cancellation performs no automatic refund.

## Other commands

Run these from `/Users/sebinalbert/repos/hyperlane-shuttle` after `cd` into that directory.

| Purpose | Command |
| --- | --- |
| Lint backend and contracts | `npx eslint apps/hyper-core libs --max-warnings 0` |
| Type check | `npx tsc --project apps/hyper-core/tsconfig.app.json --noEmit` |
| Build compiled entry points | `npm run hyper-core:build` |
| Build and start Hyper Core with the supplied runtime environment | `npm run hyper-core` |
| Start compiled development API | `node apps/hyper-core/scripts/run.cjs start development` |
| Start compiled staging API | `npm run hyper-core:staging` |
| Start compiled production API | `npm run hyper-core:start` |
| Run development worker | `node apps/hyper-core/scripts/run.cjs worker development` |

The worker runs when launched explicitly. It processes email notices and reminders when SMTP and a sender address are configured, and reconciles card payments when Stripe is configured. Stop the worker process to stop background processing.

## Environment selection and deployment

Use `scripts/run.cjs` or the npm commands above. The launcher selects `APP_ENV`, sets `NODE_ENV` and disables Nx automatic dotenv loading before starting Nx. Avoid bare `nx serve` for environment-specific runs.

The launcher loads `apps/hyper-core/.env.<environment>`. When running the compiled API directly, setting `HYPER_CORE_APP_ROOT` selects a directory that must contain a readable `.env.<environment>`. Process environment variables take precedence. A hosted staging or production process can also use injected variables alone by leaving `HYPER_CORE_APP_ROOT` unset.

Staging and production use `NODE_ENV=production`. Use separate credentials, HTTPS URLs, and exact frontend origins. Session cookies default to secure in these environments. Configure trusted reverse proxies before relying on secure cookies behind a proxy. Use a separate schema setup account and give the API and worker runtime permissions. Build first, then start compiled JavaScript; do not use a development server for hosting.

## Deploy the API to Hostinger Managed Node.js

In hPanel, create a **Web App**, connect the repository and branch containing the Nx workspace, and set the build and output settings manually. Use the repository root so npm can install the workspace dependencies and Nx can resolve the shared libraries.

| Setting | Value |
| --- | --- |
| Framework preset | NestJS |
| Root directory | Repository root (`./`) |
| Node.js | 24 LTS, at least 24.15.0 for the workspace dependencies |
| Package manager | npm |
| Build command | `npm run build:hypercore` |
| Output directory | `dist` |
| Entry file | `main.js` in the build output |
| Start command, if exposed and run from the repository root | `npm run start:hypercore` |

Add the settings from [the staging template](.env.staging.example) under **Environment Variables**. Set `APP_ENV=staging`, `NODE_ENV=production` and `PUBLIC_API_URL=https://api-staging.hyperlane.ca`. Use a separate, empty MariaDB database for a fresh staging deployment. Copy the staging database name and username from hPanel, and use the host for connections from the Node app. Hostinger documents `localhost` for databases on the same web hosting plan. The database user needs permission to initialize the tables in [schema.sql](database/schema.sql). Copy production data only through an explicit migration.

Leave `HYPER_CORE_APP_ROOT` unset when using hPanel variables. Hyper Core uses the host-injected `PORT` when supplied. For production use `APP_ENV=production` and the production URLs and credentials.

For a clean build, run `npm ci` followed by `npm run build:hypercore` from the repo root. The root `.npmrc` includes build dependencies such as Nx even when hPanel sets `NODE_ENV=production`. If the deployment log reports that the Nx CLI is missing, confirm hPanel is deploying the revision with this `.npmrc`; an explicit install command can use `npm ci --include=dev`. The standalone release in `dist` contains the entry points, runtime package and lockfile, and database schema. Tests and legacy migration files remain in source control and aren't packaged in the release.

To build and start the same process in one command from the repo root with your local staging environment file, run:

```sh
APP_ENV=staging NODE_ENV=production HYPER_CORE_APP_ROOT="$PWD/apps/hyper-core" npm run hyper-core
```

The command builds first and starts `main.js` once the build succeeds. In hPanel, use the separate build and entry settings in the table so Hostinger can publish the build before starting it. Only `main.js` needs to run for the managed deployment, and the hPanel cron job triggers the background batches inside it.

Check both endpoints after deploying:

```sh
curl -fsS https://api-staging.hyperlane.ca/api/v1/health/live
curl -fsS https://api-staging.hyperlane.ca/api/v1/health/ready
```

If the build completes and publishing fails, open the failed deployment's details in hPanel. Check **Runtime logs** for startup errors when the application starts. [Hostinger deployment troubleshooting](https://www.hostinger.com/support/how-to-troubleshoot-a-failed-node-js-deployment-using-build-logs/)

### Run background jobs in the managed API process

For managed staging, add `OUTBOX_CRON_TOKEN` to the Web App's environment variables using a random token from `openssl rand -hex 32`. With that token set, `main.js` serves a protected `POST /api/v1/internal/outbox/run` endpoint. Each call schedules due reminders and payment checks and processes up to 25 queued jobs in the existing API process. It stops taking new jobs after 30 seconds and lets the current job finish. The MariaDB outbox keeps its existing leases, deduplication and retry rules.

On Hostinger, create a private file named `.hypercore-staging-cron` in your hosting account's home directory and set its permissions to `600`. Use the same token as the Web App.

```ini
url = "https://api-staging.hyperlane.ca/api/v1/internal/outbox/run"
request = "POST"
header = "Authorization: Bearer REPLACE_WITH_THE_STAGING_TOKEN"
fail
silent
show-error
max-time = 110
```

In hPanel, add a custom cron job under **Cron Jobs** to run the command below every minute, or at the shortest interval your plan offers. A successful call returns a JSON count of jobs processed. Check the cron and API logs after the first run. The API and scheduled jobs use one running Node.js process. Use `worker.js` on a host that supports continuous workers when you need continuous polling instead. [Hostinger Node.js cron jobs](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/) · [Hostinger Node.js limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/)

```sh
curl --config "$HOME/.hypercore-staging-cron"
```

## Deploy Hyper Core to a Hostinger VPS

Run from the Nx repository root after installing the workspace dependencies with `npm ci`. The local entry points under `scripts/` build Hyper Core and send its compiled release over SSH and rsync. They default to the legacy Hostinger SSH target. Set both SSH overrides if the Hyper Core VPS uses a different host or port, and check the target with `--dry-run`.

```sh
./scripts/staging/deploy-hyper-core.sh --dry-run
./scripts/prod/deploy-hyper-core.sh --dry-run
DEPLOY_SSH_SERVER=deploy@vps.example.com DEPLOY_SSH_PORT=22 ./scripts/staging/deploy-hyper-core.sh
```

| Option | Default |
| --- | --- |
| `DEPLOY_SSH_SERVER` | Legacy Hostinger SSH `user@host` set in the local script, using key-based authentication |
| `DEPLOY_SSH_PORT` | Legacy Hostinger SSH port set in the local script |
| `DEPLOY_REMOTE_DIR` | `/opt/hyper-core/staging` or `/opt/hyper-core/production`. Match any override in both systemd units. |
| `DEPLOY_HEALTH_URL` | `https://api-staging.hyperlane.ca/api/v1/health/ready` or `https://api.hyperlane.ca/api/v1/health/ready` |
| `--dry-run` | Prints the target, service names and readiness URL without connecting or building |

### One-time VPS setup

1. Install Node.js with npm, rsync, curl and flock on the VPS. Use the same Node.js major version as the build machine. The unit templates expect Node at `/usr/bin/node`. Create a non-root SSH deployment user and a dedicated `hyper-core` runtime user and group.
2. For each environment on that VPS, give the deployment user write access to `/opt/hyper-core/<environment>` and its `releases` directory. The runtime user needs read and traverse access to releases and write access to `/opt/hyper-core/<environment>/logs`. Place `.env.staging` or `.env.production` in that environment's `config` directory. Grant only the required accounts read access to the file. Use the [staging template](.env.staging.example) or [base example](.env.example) to configure the database, session, frontend origins and provider credentials. Use separate databases and credentials for staging and production.
3. Copy the two systemd templates from your local `scripts/systemd/` directory to the VPS. From the directory containing the copied files, install and enable the services for the environment hosted there.

   ```sh
   environment=staging # Use production on the production host.
   sudo install -m 0644 hyper-core-api@.service hyper-core-worker@.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable "hyper-core-api@$environment.service" "hyper-core-worker@$environment.service"
   ```

4. With `visudo`, grant the SSH deployment user passwordless permission for the exact `/usr/bin/systemctl restart` and `/usr/bin/systemctl stop` commands for that environment's API and worker units. The deployment starts both services on the first release.
5. Point the API subdomain at the VPS and configure an HTTPS reverse proxy to the API's private `PORT` (default `3000`). If staging and production share a VPS, use distinct ports and route each API hostname to its own port. Forward the original HTTPS scheme and set `TRUST_PROXY_HOPS` to match the proxy chain.

Each deploy installs the release's locked production dependencies on the VPS, switches the `current` symlink, restarts both services and checks HTTPS readiness and systemd service state. If activation fails, the script restores the previous release when one exists. Apply any required existing-database migrations as a separate step before activating incompatible code. The release rollback switches application files and does not revert database changes.

## Runtime logs

The NestJS API and worker write JSON logs to both the console and a file. On Hostinger Managed Node.js, leave `LOG_FILE` unset to use `$HOME/hypercore-logs/staging.log` for staging and `$HOME/hypercore-logs/production.log` for production. The app creates the directory and file with owner-only permissions. Because this directory lives outside the release, a redeploy appends to the same file. Read it over SSH:

```sh
tail -n 100 "$HOME/hypercore-logs/staging.log"
```

When using the local workspace launcher, the default is `logs/hyper-core.log`.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
tail -f logs/hyper-core.log
rg -F 'YOUR_REQUEST_ID' logs/hyper-core.log
```

Use the `X-Request-ID` response header to find a request's route, status, duration and any server error entry. Entries use UTC timestamps. Request bodies, query strings, cookies, credentials and raw exception stacks are excluded.

Set `LOG_FILE` in the selected environment file or hPanel to override the default. For a hosted override, use an absolute path outside the release and web root. Relative paths are resolved from the workspace root when using the launcher. Set `LOG_LEVEL` to `verbose`, `debug`, `info`, `warn`, `error` or `fatal`. The app opens the file for each append, so the host's log tooling can rotate it by renaming the file while the process runs.


## Driver and admin account separation

The full-account cutover, ID registry, migration commands, validation and rollback are documented in [20261115-staff-accounts.md](database/migrations/20261115-staff-accounts.md). Existing databases must complete this cutover before starting the matching backend.

## Minimal admin account columns

Apply [20261115-minimal-admin-columns.sql](database/migrations/20261115-minimal-admin-columns.sql) after the staff split and with the matching backend changes installed. Stop writers and back up the database before this cleanup. It retains `id`, `account_kind`, `role`, `full_name`, `email`, `password_hash`, `is_active`, `created_at` and `updated_at` in `shuttle_admins`. Admin accounts use Google sign-in; customer/driver contact and OTP functionality remains unchanged. The shared profile response supplies null contact fields and a constant admin account type without storing those fields.

## Minimal driver and customer account columns

After the staff split, apply [20261115-minimal-driver-user-columns.sql](database/migrations/20261115-minimal-driver-user-columns.sql) with the matching backend code, writers stopped and a backup verified. Drivers keep identity, contact, credential, verification, active and timestamp fields; their constant role/account type are computed in responses. Customers retain business type, company and profile/contact fields. Both tables drop obsolete `otp_code`, `otp_channel` and `otp_expires_at`; current OTP challenges remain in `hyper_core_otp_challenges`.


## Generic location IDs

Apply [20261115-remove-airport-id.sql](database/migrations/20261115-remove-airport-id.sql) after the location merge, endpoint rename and private charter retirement. Install the matching API, admin and booking app versions together; stop all writers and verify a backup before running SQL. Do not restart old API/PHP clients afterward. Reload open forms to discard old payloads.

The migration removes `airport_id` from `shuttle_locations`, `shuttle_trips` and `shuttle_pickup_points`, replacing the trip search index with `(from_location_id,to_location_id,trip_date)`. It preserves trip endpoints, stop ownership, bookings and their IDs. The city-to-airport association is discarded and can only be recovered from the backup. Kiosk destinations now come from future, active, open/scheduled airport-to-city trips to Kitimat or Prince Rupert, until departure. A city can have trips from multiple airports.

Trip create/update payloads and public schedule filters now use only `from_location_id` and `to_location_id`, plus the service date. Booking responses expose the same endpoints. Standard stops use `location_id` with `point_type`; location writes accept name/type/active with no airport association. Kiosk responses use `fromLocationId`/`toLocationId` for destinations and trips, and `locationId`/`pointType` for stops. Old airport-specific payloads are rejected. The API still returns derived `from_type`, `to_type`, `city_id` and `direction` fields for filters and display; these are no longer trip table columns.

The SQL is re-runnable, validates canonical endpoints first, and refuses incomplete legacy migrations or unexpected external references. Historical migration scripts and their legacy fixtures intentionally retain the old column names to support upgrades. No application database is migrated automatically by applying source changes.

## User account type cleanup

Apply [20261115-remove-user-account-type.sql](database/migrations/20261115-remove-user-account-type.sql) after the staff split, with the matching backend installed, all writers stopped and a backup verified. It removes only `shuttle_users.account_type`. User roles determine the normalized API/profile `accountType`: `customer` → `individual`, `hotel` → `hotel`, `corporate` → `corporate`. Login, sessions, registration, kiosk registration and promotion eligibility retain this public contract. `shuttle_bookings.account_type` remains a historical pricing snapshot.

The migration rejects mismatched legacy role/type combinations instead of rewriting business classifications. Review conflicts before re-running; do not use `--force`. Contact/company data, passwords, verification flags, IDs and timestamps are preserved. The SQL is safe to re-run and is not applied to your application database automatically.

## Saved passenger notes cleanup

Apply [20261115-remove-saved-passenger-notes.sql](database/migrations/20261115-remove-saved-passenger-notes.sql) with matching API/booking app versions installed, writers stopped and a backup verified. The saved-passenger API accepts and returns only names and phone numbers alongside its IDs; notes are no longer accepted or displayed. The migration drops only `shuttle_saved_passengers.notes`, preserving saved-passenger IDs, owners, names, phones and creation timestamps. Existing booking-specific traveller notes remain stored for history; new passenger detail requests collect names, required additional-passenger phone numbers and optional email addresses. The SQL is safe to re-run; discarded saved notes require the backup to recover.

## Simplified trip locations

After completing the earlier location migrations, back up the database, stop all writers and apply [20261117-simplify-trip-locations.sql](database/migrations/20261117-simplify-trip-locations.sql) before restarting the updated apps:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261117-simplify-trip-locations.sql;
```

This affects only `shuttle_trips`: it removes `from_type`, `to_type`, `city_id`, `direction` and any remaining generated `airport_id`. It validates the existing endpoint pairs, replaces composite type foreign keys with location-ID foreign keys, and creates `(from_location_id,to_location_id,trip_date)` for schedule searches. Existing trips, endpoint IDs, driver/vehicle assignments and booking/payment links are preserved. Unrelated constraints and indexes remain. The migration supports older constraint names, refuses invalid endpoint data before altering the table and can be re-run.

Location types are immutable through the catalog APIs. Trip writes reject missing locations, identical IDs and same-type pairs, and block endpoint changes after bookings are attached. Public schedule searches and pricing require active locations with opposite types. Types and city/direction values remain available as derived response fields; do not send `from_type`/`to_type` in trip write or schedule requests.

Focused verification: `node --test apps/hyper-core/tests/admin.test.cjs apps/hyper-core/tests/admin-client.test.cjs apps/admin/tests/api-wiring.test.cjs apps/hyper-core/tests/trip-location-simplification.test.cjs`. The MariaDB test uses a disposable database with no network listener and covers fresh installs, upgrades, retries, derived fields in both directions, invalid data, foreign keys and retained booking/payment links.

## Booking until departure

`booking_cutoff_minutes` has been removed from trip storage, catalog payloads and the admin editor. Pricing/reservation and kiosk availability now accept future departures without an advance cutoff window. At or after departure, booking is rejected. Active locations, bookable trip status and seat-capacity checks still apply. Vehicles are optional; assigned vehicles must be active.

Back up the database, stop writers and apply [20261117-remove-booking-cutoff.sql](database/migrations/20261117-remove-booking-cutoff.sql) before restarting the updated apps:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261117-remove-booking-cutoff.sql;
```

The migration drops only the per-trip setting and dependent cutoff checks/indexes, preserves trips and booking/payment links, and can be re-run. It also works if the column is already absent. No global cutoff setting replaces it.

## Indexed OTP lookups

Apply [20261117-auth-lookup-indexes.sql](database/migrations/20261117-auth-lookup-indexes.sql) after the staff split, before starting this backend version. It also renames the legacy `hyper_core_auth_challenges` table automatically if needed, preserving pending OTPs:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261117-auth-lookup-indexes.sql;
```

`shuttle_users.phone_lookup` stores digits from the primary phone, falling back to `alt_phone` when the primary is blank. MariaDB generates and indexes this value, backfills existing rows, and updates it on contact edits; applications must not write it directly. OTP searches use this index and still reject duplicate matches within or across customer and driver accounts. Local Canadian and international phone matching are preserved. Driver lookups retain their existing normalization.

The nonunique `hyper_core_otp_challenges.session_hash` index speeds cancellation of all challenges for a browser session. Challenge contents and expiry behavior are preserved. The migration can be re-run, including after a previous partial attempt. It refuses to proceed if neither OTP table exists or if both names exist; it does not create an empty replacement or delete challenges. The indexes are also reflected in `schema.sql` for fresh databases. Adding the stored column rebuilds the user table; schedule the migration for a quiet period and back up first.

## Booking lookup indexes

Apply [20261117-booking-lookup-indexes.sql](database/migrations/20261117-booking-lookup-indexes.sql) to add the nonunique `(trip_id,status,passenger_total)` index for seat availability and `(promo_code,status,discount_amount)` for promotion usage counts:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261117-booking-lookup-indexes.sql;
```

Both indexes are included in the fresh schema and ORM metadata. The migration preserves booking data and existing indexes and can be re-run. Schedule index creation for a quiet period on a large database. Compare `EXPLAIN` plans for the seat and promotion queries against representative data to measure the benefit.

## Admin Google sign-in

The admin login page uses Google exclusively. The admin password-login endpoint is removed, and the shared password-login endpoint rejects all admin roles. Google authentication grants access only when the verified Gmail or Google Workspace email matches an existing active row in `shuttle_admins`. Its role and permissions come from the database. It does not create accounts, promote customers/drivers, or bypass inactive-account checks. No schema changes are required.

Google sign-in is always enabled in development, staging and production; there is no feature flag. Each environment must supply its admin URL and OAuth credentials; startup fails clearly if required configuration is missing. Set these backend environment values for each deployment:

```dotenv
ADMIN_APP_URL=http://localhost:4201
GOOGLE_CLIENT_ID=YOUR_WEB_CLIENT_ID.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=YOUR_WEB_CLIENT_SECRET
```

Use a Google OAuth client of type **Web application**. In Google Cloud, configure:

| Environment | Authorized JavaScript origin | Authorized redirect URI |
| --- | --- | --- |
| Local | `http://localhost:4201` | `http://localhost:4201/auth/callback` |
| Staging | `https://admin-staging.hyperlane.ca` | `https://admin-staging.hyperlane.ca/auth/callback` |

For production, substitute the actual admin origin. `ADMIN_APP_URL` must match an entry in `CORS_ORIGINS`; hosted deployments require HTTPS. Configure the OAuth consent screen and, while the Google project is in testing, add the administrators as test users. Restart Hyper Core after changing credentials. The admin host must serve `index.html` for `/auth/callback`; the deployment script supplies the SPA rewrite rules.

The frontend obtains a CSRF-protected authorization URL, redirects to Google, then posts the returned code/state to Hyper Core. Hyper Core validates a single-use, five-minute browser-session state and exchanges the code with PKCE. Identity is fetched directly from Google's HTTPS userinfo endpoint using the server-obtained access token. The client secret and Google access token remain on the backend; neither is returned to the frontend or saved in its session. Successful login rotates the existing Hyper Core session and CSRF token. Cancellation, stale state, invalid Google responses and unauthorized accounts return to sign-in with a useful message. In staging and production, only verified `@hyperlane.ca` Google Workspace accounts (with the matching hosted-domain claim) and the exact address `sebinalb@gmail.com` can sign in. Both still require an existing active administrator record. Other Gmail and Workspace domains remain available in development only. Google accounts using unrelated third-party email addresses cannot sign in.

Endpoints: `GET /api/v1/admin/auth/google` returns only feature availability; `POST /api/v1/admin/auth/google/start` and `POST /api/v1/admin/auth/google/callback` require the existing CSRF cookie/header protection. Keep credentials in ignored environment files or the deployment secret store.

## Pickup point names

Standard pickup/dropoff points display their `name` and associated location. Their separate `address` column and admin address input have been removed. Stop writes no longer accept `address`. Custom passenger addresses remain in `shuttle_user_addresses`; booking details continue returning those custom addresses, while standard stops return their names with a null address.

For an existing database, back up any stop addresses you need to retain and apply the following before restarting the matching API and apps:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261122-remove-pickup-point-address.sql;
```

The migration can be re-run. It preserves pickup-point IDs, names, parent locations, defaults, activity and booking references, and changes no user-address data. Fresh databases use the updated `schema.sql`; startup does not alter an existing table.

## Simplified pickup point ownership

`shuttle_pickup_points` now stores `id`, required `location_id`, `name`, `is_default`, `active` and `created_at`. The stop API continues returning `point_type` as a read-only alias of `shuttle_locations.type`, so city and airport dropdowns work without storing that type twice. The admin's `point_type`/`owner_id` input remains a validated location selection; only `location_id` is written. The generated stop `city_id` is removed. Custom booking addresses are resolved directly through `shuttle_bookings.pickup_address_id` and `dropoff_address_id`.

With writers stopped and a backup verified, apply:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261122-remove-pickup-point-address.sql;
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261122-simplify-pickup-points.sql;
```

The simplification preserves standard stop IDs, names, defaults and booking references, replaces the composite type foreign key with a location-ID foreign key, and can be re-run. It refuses missing/invalid parent locations, conflicting stored types, or legacy rows with `user_address_id` before altering the table. Legacy private pickup rows must first be migrated to the booking's direct address fields and retired from the standard catalog; they must not become publicly visible standard stops. No legacy address association is silently discarded. Fresh installs use the updated baseline; existing tables require this explicit migration.

### Trip lifecycle

Trips use `draft`, `open`, `departed`, `completed` and `cancelled`; the trip `active` flag is removed. New trips default to `draft` and are hidden from public and kiosk schedules until published as `open`. Booking also requires active locations, a future departure and enough available seats. A vehicle can be assigned later; until then availability has no capacity limit and the public schedule displays Available. Assigned vehicles must be active and their passenger capacity limits available seats. Fullness is calculated from capacity and seat-holding bookings, so a cancelled reservation releases seats without changing the trip status.

Admin can publish a draft, mark an open trip departed, and mark a departed trip completed. Draft/open trips may be cancelled. Open trips may return to draft only if no bookings are attached. Terminal trips cannot be reopened. Endpoint changes remain blocked once bookings exist. Changing a trip status does not change passenger booking/payment statuses or automatically issue refunds or cancellation notices; handle affected reservations separately.

The optional `estimated_departure_at` is a **local service datetime**, stored as `YYYY-MM-DD HH:mm:ss` and accepted by the catalog API as `YYYY-MM-DDTHH:mm` (no UTC offset). It must be later than the scheduled departure. Admin and the public booking schedule display it alongside the original time; booking cutoffs, kiosk availability and departure reminders use the estimate when present. Send `null` to clear it. It does not automatically send a delay notification or resend a reminder already marked sent.

For existing databases, stop the API and worker, back up the database, then run:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261122-trip-lifecycle.sql;
```

The migration can be rerun. It maps `scheduled`, `full` and `delayed` to `open`, and inactive pre-departure trips to `draft`. Existing `departed`, `completed` and `cancelled` statuses are retained even when inactive. IDs, assignments, and booking/payment references remain unchanged. No delay estimate is invented for legacy delayed trips; review them and enter the new departure time in Admin. Fresh databases already use the new structure in `schema.sql`. Earlier trip INSERT examples containing `active`, `scheduled`, `full` or `delayed` must be updated.

### Single passenger count and passenger names

Quote/create requests use `passengerCount` (integer 1–100, including the lead passenger), replacing `adults`, `children` and `infants`. Booking creation requires exactly that many `travellers`, each with `fullName`; additional passengers must have a valid `phone` and may supply an optional `email`. Passenger age and notes are not accepted; booker contact details and booking instructions remain. The lead passenger uses the booker name by default. Child-safety notices are selected with a local children/infants declaration rather than numeric ages; the existing `childSafetyAgreed` acknowledgement is retained. Every traveller reserves one seat and pays the same passenger fare.

For existing databases, stop the API/worker and apply:

```sql
SOURCE /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/database/migrations/20261122-single-passenger-count.sql;
```

This historical migration removes the three split-count columns from `shuttle_bookings`. Existing `passenger_total`, passenger IDs, booking links and historical phone/notes are retained. It also introduced an age column that is now retired. After this migration, apply [20261126-remove-passenger-age.sql](database/migrations/20261126-remove-passenger-age.sql) to permanently remove previously captured ages. Stop the API and worker, apply the migration, and deploy the matching Booking/Kiosk, Admin and API versions together. The removal is safe to rerun; fresh databases use the baseline schema without age.

```sql
SOURCE apps/hyper-core/database/migrations/20261126-remove-passenger-age.sql;
```

### Normal runtime configuration

Booking quotes and writes are available by default; there is no migration/cutover write switch. Access control, validation, capacity locks, payment verification and idempotency remain enforced. Configure the selected environment file using the PHP deployment’s connection/provider values, with separate environment credentials.

A nonempty `STRIPE_SECRET_KEY` enables card checkout automatically. `STRIPE_WEBHOOK_SECRET` enables verification of Stripe webhook deliveries; missing or invalid signatures are always rejected. Without a webhook secret, use checkout return/API reconciliation and run the worker to reconcile payments in the background. The API never trusts a browser payment-success flag. Test environments still reject live Stripe credentials.

Starting the worker explicitly enables configured background services: SMTP plus `MAIL_FROM_EMAIL` enables email delivery; configured Twilio messaging enables SMS delivery; either enables booking notices and reminders; the Stripe key enables payment reconciliation. `WHATSAPP_ENABLED` and `KIOSK_ENABLED` control actual optional features. Database TLS, session cookies and notification sandbox settings remain operational/security settings. TypeORM synchronization stays disabled in code; apply existing-database changes with the provided SQL files.

Public and kiosk bookings accept online card payments only. The manual-payment deployment flag and public checkout option have been removed. Valid zero-value bookings still use `free`; the backend verifies the quoted total before accepting that method. Historical manual/invoice records and authorized staff payment-recording workflows remain supported.

### Guest customer checkout

The public Booking app does not require sign-in at checkout. CSRF-protected and rate-limited guest endpoints support quoting, creation and payment:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/v1/guest/bookings/quote` | Individual-customer quote and promo validation |
| POST | `/api/v1/guest/bookings` | Create/reuse a customer and reserve the trip; requires `Idempotency-Key` |
| POST | `/api/v1/guest/bookings/:id/checkout` | Start/resume Stripe for a booking created in this browser session |
| POST | `/api/v1/guest/bookings/:id/checkout/reconcile` | Verify that booking’s current payment status |

A new customer receives an unverified account with an unusable password; they can sign in later using OTP. Existing active customer accounts are reused only when normalized email/phone contacts match. Guest checkout never changes an existing profile, sets verification flags, authenticates an account, or grants access to its earlier bookings. Conflicting or staff/business contacts require separate sign-in or corrected personal details. Guest promotions use the individual account type. Booking snapshots retain the contact details entered for that trip.

Only bookings created through the guest endpoint are granted session-specific checkout access (up to the 20 most recent bookings). Session expiry requires normal account sign-in to recover access. Requests are limited per IP over a 15-minute window, and retries use a session-bound idempotency scope to prevent duplicate reservations. Card payments and zero-total promotions retain the same server pricing, seat locks and Stripe reconciliation checks as authenticated bookings. No new database tables or migrations are required beyond the current baseline schema.

Passenger phone numbers use the existing nullable `shuttle_booking_passengers.phone` column for historical compatibility. New booking and kiosk requests require a phone for every additional passenger; supplied numbers are validated and stored as international E.164 values. Optional email addresses are subject to the same hosted email guardrails as the booker. Name-only passenger edits retain existing contacts; additional passenger phones cannot be explicitly cleared.

### Customer email guardrails

Staging and production automatically validate customer email addresses on registration, guest booking, signed-in booking, kiosk booking, booking contact changes and starting pending card checkout. There is no enable/disable environment flag. Development keeps test addresses available; normal request DTO format validation still applies.

The server normalizes email addresses and rejects malformed addresses, reserved/example domains, obvious placeholder local parts (such as `test123` and `noreply`), and known disposable domains including their subdomains. A bundled CC0 disposable-domain snapshot supplies the blocklist; see [the email-policy source notes](src/app/shared/email/README.md) for provenance and refresh instructions. Personal and business domains, internationalized domains and normal plus aliases remain supported.

Hosted email domains must publish a non-null MX record. Configure normal DNS resolution/outbound DNS access on the API server. DNS timeouts or failures block the write with retryable `EMAIL_VALIDATION_UNAVAILABLE` (503), while confirmed missing mail records return `EMAIL_DOMAIN_UNDELIVERABLE` (400). Positive checks cache for five minutes, negative results for one minute, with bounded cache size and concurrent lookups. Only the domain is sent to DNS; no full address is sent to an email-validation provider.

Blocked operations do not create customer accounts or bookings or start Stripe checkout. Existing payment reconciliation, webhooks and paid booking history remain available. Existing accounts are not deleted and nothing is marked `email_verified` by these checks. Apply/deploy the rebuilt API and booking app together; no database migration or new credentials are required.

These checks cannot prove that a particular inbox exists or that the customer owns it. Enforcing ownership requires email OTP or a confirmation link, which is separate from the existing phone-based sign-in flow.

### Passenger contact notifications

Apply [20261127-passenger-email.sql](database/migrations/20261127-passenger-email.sql) before deploying the updated API and worker. This adds nullable `shuttle_booking_passengers.email`, retains historical passengers, and is safe to rerun. The fresh schema already includes it.

```sql
SOURCE apps/hyper-core/database/migrations/20261127-passenger-email.sql;
```

Booking status updates, trip reminders and manual dispatch notifications include both the booker and passenger contacts. Each normalized contact receives one copy per configured channel per event; SMS uses phone numbers, email uses supplied addresses. Shared booker/passenger contacts are deduplicated. Individual deliveries are queued as independent outbox jobs, so one failed recipient does not block the others. Reminder flags indicate that all per-recipient deliveries have been queued; delivery completion/retries are tracked on the notification outbox rows.

Run the notification worker and configure SMTP for email and Twilio account/token plus sender or messaging service for SMS. Automatic notices use only configured channels. Development/staging sandbox allowlists still apply to every recipient. No messages are sent by the test suite.

### Trip capacity removal

`shuttle_trips.seat_capacity` and its check constraint are removed from the baseline schema, API and admin editor. Apply [20261127-remove-trip-seat-capacity.sql](database/migrations/20261127-remove-trip-seat-capacity.sql) to existing databases with the API and worker stopped, and deploy matching Booking/Admin/API versions. The migration preserves trip IDs, assignments and booking links and supports reruns.

There is no stored capacity on trips. Assigned vehicles provide the seat limit from `shuttle_vehicles.passenger_capacity`; reservations are deducted as before. Open future trips without a vehicle remain bookable and report `remaining_seats: null` (unknown capacity), shown as Available instead of a made-up count. Trip status, active location checks and departure-time checks remain enforced. Assigning a vehicle or reducing its capacity below reserved seats is rejected.
