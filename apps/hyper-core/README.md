# HyperCore

HyperCore (`apps/hyper-core`, Nx project `hyper-core`) is the NestJS backend for Hyperlane's shuttle booking, admin and driver applications. It will gradually replace the legacy PHP backend while preserving existing bookings, payments and customer history.

The app is a modular monolith backed by MySQL/MariaDB. Controllers handle HTTP, services own business rules, and repositories handle SQL. Add feature modules when their behavior is implemented.

The 15 shuttle table mappings live in `src/app/modules/<feature>/*.entity.ts` and are registered in [DatabaseModule](src/app/shared/database/database.module.ts). [database/schema.sql](database/schema.sql) defines the initial MariaDB schema, including the infrastructure tables used by sessions, auth, payments and the worker. When changing the schema, update the SQL, the affected entity mappings and any affected raw queries. Apply the corresponding DDL separately to any existing database that needs to retain its data.

## What works today

The current code provides the backend foundation:

- Environment validation and database connection configuration.
- Health endpoints under `/api/v1`, request IDs and sanitized JSON errors.
- Persistent session configuration, CSRF tokens and exact-origin CORS.
- A separate outbox worker entry point.
- A notification provider with SMTP, Twilio and WhatsApp transports and a sandbox recipient allowlist.

HyperCore provides authentication, catalog, booking, payment, receipt and kiosk APIs. Production use depends on the staging verification and writer cutover gates. The worker supports dispatch notices, reminders and payment reconciliation.

## Authentication tables

The authentication flow uses four infrastructure tables. Each stores a different part of the login lifecycle.

| Table | Purpose | Actions performed |
| --- | --- | --- |
| `hyper_core_sessions` | Stores browser sessions, including the CSRF token, signed-in user ID, and authentication version. | Creates an anonymous session when requesting a CSRF token, regenerates the session after login or a password change, reads it on later requests, and destroys it on logout. Kiosk sessions use a separate cookie and store instance backed by this same table. |
| `hyper_core_auth_accounts` | Stores an account revision used to invalidate existing sessions when account access changes. | Reads the revision when loading an account. Inserts or updates it when an admin disables or re-enables the account, preventing older sessions from becoming valid again after reactivation. |
| `hyper_core_auth_challenges` | Stores pending OTP challenges with a hashed proof, contact and browser-session hashes, expiry, and remaining verification attempts. | Creates or replaces a challenge when requesting or resending a code. Checks the proof, expiry, contact, and browser session during verification. Decrements remaining attempts for incorrect codes. Deletes challenges after successful verification, cancellation, failed delivery, password changes, or account activation changes. |
| `hyper_core_auth_limits` | Stores rate-limit counters keyed by operation and hashed IP address or account/contact identity. | Creates, increments, and checks counters during password login, registration, OTP requests, OTP verification, and password changes. Expired counters reset on the next attempt. Registration also uses a phone-identity row to serialize duplicate-phone checks. |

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

For a file-based staging deployment, copy [`.env.staging.example`](.env.staging.example) to `.env.staging` and fill in the staging database credentials and session secret. With environment-only deployment, set the same values on the host and use `ENV_FILE_ENABLED=false`. Enable Stripe Checkout only after setting the staging Stripe test credentials and webhook secret.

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
| Start compiled development API | `node apps/hyper-core/scripts/run.cjs start development` |
| Start compiled staging API | `npm run hyper-core:staging` |
| Start compiled production API | `npm run hyper-core:start` |
| Run development worker | `node apps/hyper-core/scripts/run.cjs worker development` |

The worker exits when `WORKER_ENABLED=false`. Keep it disabled during initial setup. Enable individual background workflows and configure providers using the [Phase 8 runbook](../../sldc/phase-8/README.md).

## Environment selection and deployment

Use `scripts/run.cjs` or the npm commands above. The launcher selects `APP_ENV`, sets `NODE_ENV` and disables Nx automatic dotenv loading before starting Nx. Avoid bare `nx serve` for environment-specific runs.

HyperCore loads `apps/hyper-core/.env.<environment>` by default. Variables supplied by the process environment take precedence. For a deployment that supplies all settings through environment variables, set `ENV_FILE_ENABLED=false` in the process environment.

Staging and production use `NODE_ENV=production`. Use separate credentials, HTTPS URLs, and exact frontend origins. Session cookies default to secure in these environments. Configure trusted reverse proxies before relying on secure cookies behind a proxy. Use a separate schema setup account and give the API and worker runtime permissions. Build first, then start compiled JavaScript; do not use a development server for hosting.

Use the [Phase 10 runbook](../../sldc/phase-10/README.md) for the standalone release, Hostinger configuration, staging acceptance, cutover and rollback. Hostinger runtime support, persistent storage, worker execution and deployed staging database access still require verification.

## Runtime logs

The NestJS API and worker append one JSON entry per line to `logs/hyper-core.log` when launched from the workspace root. They also write the entries to the terminal. The default log directory is ignored by Git, and new log files are created with owner-only permissions.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
tail -f logs/hyper-core.log
rg -F 'YOUR_REQUEST_ID' logs/hyper-core.log
```

Use the `X-Request-ID` response header to find a request's route, status, duration and any server error entry. Entries use UTC timestamps. Request bodies, query strings, cookies, credentials and raw exception stacks are excluded.

Set `LOG_FILE` in the selected environment file to change the destination. Relative paths are resolved from the workspace root when using the launcher. Set `LOG_LEVEL` to `verbose`, `debug`, `info`, `warn`, `error` or `fatal`. Hosted deployments can use a writable, persistent path and rotate the log with the host's log tooling. The app opens the file for each append, so a rename can rotate it while the process runs.

The [Phase 9 runbook](../../sldc/phase-9/README.md) covers query review, database pool sizing and booking integrity.
