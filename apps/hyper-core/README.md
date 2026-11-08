# HyperCore

HyperCore (`apps/hyper-core`, Nx project `hyper-core`) is the NestJS backend for Hyperlane's shuttle booking, admin and driver applications. It will gradually replace the legacy PHP backend while preserving existing bookings, payments and customer history.

The app is a modular monolith backed by MySQL/MariaDB. Controllers handle HTTP, services own business rules, and repositories handle SQL. Add feature modules when their behavior is implemented.

The 15 shuttle table mappings live in `src/app/modules/<feature>/*.entity.ts` and are registered in [DatabaseModule](src/app/shared/database/database.module.ts). The schema audit uses separate historical mappings in [baseline-entities.ts](src/app/shared/database/baseline-entities.ts). Apply database structure changes through migrations and update any affected raw SQL alongside the entity.

## What works today

The current code provides the backend foundation:

- Environment validation and database connection configuration.
- Health endpoints under `/api/v1`, request IDs and sanitized JSON errors.
- Persistent session configuration, CSRF tokens and exact-origin CORS.
- Separate migration and outbox worker entry points.
- A notification provider with SMTP, Twilio and WhatsApp transports and a sandbox recipient allowlist.

HyperCore provides authentication, catalog, booking, payment, receipt and kiosk APIs. Production use depends on the migration and writer cutover gates. The worker supports dispatch notices, reminders and payment reconciliation.

## Run HyperCore on your Mac

Run these commands from the repository root. HyperCore uses your local MariaDB database and listens on port 3000.

### 1. Start MariaDB and install dependencies

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
brew services start mariadb
npm install
```

Use your existing development database with the legacy `shuttle_*` tables. For a fresh database, create it and restore a development copy of those tables before proceeding.

### 2. Check the development settings

Keep your existing `apps/hyper-core/.env.development`. Only create it from the example if it is missing.

```sh
if [ ! -f apps/hyper-core/.env.development ]; then
  (umask 077; cp apps/hyper-core/.env.example apps/hyper-core/.env.development)
fi
```

Check `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` and `SESSION_SECRET`. Keep `PORT=3000`, `SESSION_COOKIE_SECURE=false`, and `CORS_ORIGINS=http://localhost:4200,http://localhost:4201,http://localhost:4202`. For initial setup, leave `DB_SYNCHRONIZE`, `BOOKING_WRITES_ENABLED`, `WORKER_ENABLED` and `REMINDERS_ENABLED` set to `false`.

### 3. Build and migrate

```sh
npm run hyper-core:build
```

Your development file leaves the migration credentials blank. In macOS zsh, this block prompts for your local migration database user and password and exports them only for the migration:

```zsh
(
  read -r 'MIGRATION_DB_USER?Local migration DB user: '
  read -rs 'MIGRATION_DB_PASSWORD?Local migration DB password: '
  printf '\n'
  export MIGRATION_DB_USER MIGRATION_DB_PASSWORD
  node apps/hyper-core/scripts/run.cjs migrate development
)
```

Use a local account with DDL permissions. This creates the session, authentication and other infrastructure tables, including `hyper_core_sessions`. Run it on first setup and when new migrations are added. For the opt-in catalog, booking and payment migrations, follow the phase runbooks below after verifying the target database and backup.

### 4. Start HyperCore

```sh
node apps/hyper-core/scripts/run.cjs start development
```

Leave this terminal open. The launcher runs the compiled API and loads `apps/hyper-core/.env.development` automatically. After backend edits, rebuild and restart. For watch mode, use `npm run hyper-core:dev`.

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
| Sign-in fails with `ER_NO_SUCH_TABLE` in the logs | Run the default migration in step 3. Readiness checks connectivity, so it can pass before the session tables exist. |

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

Staging and production use `NODE_ENV=production`. Use separate credentials, HTTPS URLs, exact frontend origins and `SESSION_COOKIE_SECURE=true` in the selected environment file or through the deployment environment. Configure trusted reverse proxies before relying on secure cookies behind a proxy. Keep migration credentials out of API/worker environments. Build first, then start compiled JavaScript; do not use a development server for hosting.

Local verification used Node 26.7.0, Nx 24.0.3, NestJS 11.2.8, TypeScript 6.0.3 and disposable MariaDB 11.8.8. Type checking, lint, the production build, repeated infrastructure migration, compiled API startup, session/CSRF/CORS checks, protected Swagger routes and worker failure/lease handling passed. The Nx development serve target could not open its readiness socket in the sandbox. Use the compiled development start command above if your environment has the same restriction.

Use the [Phase 10 runbook](../../sldc/phase-10/README.md) for the standalone release, Hostinger configuration, staging acceptance, cutover and rollback. Hostinger runtime support, persistent storage, worker execution and deployed staging database access still require verification. The 15 legacy entities are mapped. The Phase 3 runbook covers the opt-in catalog schema migration. Deployed schema baselining, provider integrations and production readiness remain open.

See the [migration checklist](../../sldc/tasks.md) and [Phase 0 inventory and backup/restore runbook](../../sldc/phase-0/README.md) for migration scope and outstanding deployment evidence. The [Phase 2 runbook](../../sldc/phase-2/README.md) covers the read-only schema baseline. The [Phase 3 runbook](../../sldc/phase-3/README.md) covers catalog endpoints, the additive migration and PHP compatibility rollout.

The [Phases 5–6 runbook](../../sldc/phase-5-6/README.md) covers booking, traveller, charter and promotion APIs, and the write cutover gates.

The [Phase 7 runbook](../../sldc/phase-7/README.md) covers Stripe checkout, receipts and kiosk deployment.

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
