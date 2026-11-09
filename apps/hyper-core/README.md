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

Check `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` and `SESSION_SECRET`. Keep `PORT=3000`, `SESSION_COOKIE_SECURE=false`, and `CORS_ORIGINS=http://localhost:4200,http://localhost:4201,http://localhost:4202`. For initial setup, leave `DB_SYNCHRONIZE`, `BOOKING_WRITES_ENABLED`, `WORKER_ENABLED` and `REMINDERS_ENABLED` set to `false`.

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

Staging and production use `NODE_ENV=production`. Use separate credentials, HTTPS URLs, exact frontend origins and `SESSION_COOKIE_SECURE=true` in the selected environment file or through the deployment environment. Configure trusted reverse proxies before relying on secure cookies behind a proxy. Use a separate schema setup account and give the API and worker runtime permissions. Build first, then start compiled JavaScript; do not use a development server for hosting.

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
