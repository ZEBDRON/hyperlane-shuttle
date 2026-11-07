# HyperCore

HyperCore (`apps/hyper-core`, Nx project `hyper-core`) is the NestJS backend for Hyperlane's shuttle booking, admin and driver applications. It will gradually replace the legacy PHP backend while preserving existing bookings, payments and customer history.

The app is a modular monolith backed by MySQL/MariaDB. Controllers handle HTTP, services own business rules, and repositories handle SQL. Add feature modules when their behavior is implemented.

## What works today

The current code provides the backend foundation:

- Environment validation and database connection configuration.
- Health endpoints under `/api/v1`, request IDs and sanitized JSON errors.
- Persistent session configuration, CSRF tokens and exact-origin CORS.
- Separate migration and outbox worker entry points.
- A notification provider that enforces sandbox recipients; delivery transports are still pending.

Configuration, database, notifications and catalog modules are registered. Booking APIs, authentication/login, payments and reminder generation are future migration work. The existing PHP application remains responsible for those workflows. Authentication guards are scaffolding, not a working login system.

## Prerequisites

- Node.js and npm compatible with the workspace's Nx 24, NestJS 11 and TypeScript 6 dependencies.
- A separate local MySQL/MariaDB database.
- A runtime database user with DML permissions, plus a separate migration user with the required DDL permissions.

Run every command below from the **repository root**:

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
```

If you open a terminal inside the app directory, return to the repository root first:

```sh
# From /Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core
cd ../..
```

On another machine, replace `/Users/sebinalbert/repos/hyperlane-shuttle` with your checkout path. Do not run the npm or Nx commands from `apps/hyper-core`.

| Path | Purpose |
| --- | --- |
| `/Users/sebinalbert/repos/hyperlane-shuttle` | Working directory for installation, build, migration, API, worker, lint and type-check commands |
| `/Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core` | Application source and README |
| `/Users/sebinalbert/repos/hyperlane-shuttle/apps/hyper-core/.env.development` | Local environment file to edit |
| `/Users/sebinalbert/repos/hyperlane-shuttle/dist/apps/hyper-core` | Compiled output; launch it using the commands from the repository root |

## Local setup

Working directory: `/Users/sebinalbert/repos/hyperlane-shuttle`.

1. Install workspace dependencies:

   ```sh
   npm install
   ```

   Install from the workspace root so Nest and its integrations resolve from the same dependency tree. If you previously installed a separate `apps/hyper-core/node_modules`, move it aside before building.

2. Create your local configuration:

   ```sh
   cp apps/hyper-core/.env.example apps/hyper-core/.env.development
   ```

   Edit `.env.development` with your local values:

   | Variable | Local setting |
   | --- | --- |
   | `DB_HOST`, `DB_PORT` | Your local database host and port |
   | `DB_NAME` | An existing, dedicated development database |
   | `DB_USER`, `DB_PASSWORD` | Runtime database credentials; both must be nonempty |
   | `SESSION_SECRET` | A random secret of at least 32 characters |
   | `MIGRATION_DB_USER`, `MIGRATION_DB_PASSWORD` | Separate credentials used only by the migration command |
   | `CORS_ORIGINS` | Exact frontend origins, separated by commas |

   Keep the example's localhost URLs, `SESSION_COOKIE_SECURE=false`, `DB_SYNCHRONIZE=false`, `WORKER_ENABLED=false`, `REMINDERS_ENABLED=false` and `NOTIFICATION_SANDBOX_MODE=true` for initial local setup. Real environment files are ignored by Git. Remove migration credentials from the runtime environment after migration.

3. Build the API, worker, migration and baseline entry points:

   ```sh
   npm run hyper-core:build
   ```

   Expected output: `dist/apps/hyper-core/main.js`, `worker.js`, `migrate.js` and `baseline.js`. A build does not start the app or connect to the database.

4. Create the infrastructure tables in your development database:

   ```sh
   node apps/hyper-core/scripts/run.cjs migrate development
   ```

   This creates session, command/idempotency and outbox infrastructure, along with TypeORM migration bookkeeping. It does not migrate the 15 legacy shuttle tables or create the database itself. The HTTP app never creates tables automatically. Back up and verify restoration before running migrations against an existing environment.

5. Start the development API:

   ```sh
   npm run hyper-core:dev
   ```

   The default API base URL is `http://localhost:3000/api/v1`.

## Check the running API

Open a second terminal while the API is running:

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
```

The HTTP checks below work from any directory.

```sh
curl http://localhost:3000/api/v1/health/live
curl http://localhost:3000/api/v1/health/ready
curl -c /tmp/hyper-core-cookies.txt http://localhost:3000/api/v1/auth/csrf
```

`live` reports process health; `ready` checks the database with `SELECT 1`. The CSRF endpoint creates a session and returns a token. Browser mutations require that session cookie, an allowed `Origin` and the token in `X-CSRF-Token`. It does not authenticate a user.

Swagger is disabled by default. If enabled with `DOCS_ENABLED=true`, `/api/v1/docs`, `/api/v1/docs-json` and `/api/v1/docs-yaml` require a Bearer token matching `DOCS_ACCESS_TOKEN` (at least 32 characters).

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

The worker exits when `WORKER_ENABLED=false`. Notification transports are not implemented, so keep it disabled during initial setup. Enabling it does not enable booking reminders.

## Environment selection and deployment

Use `scripts/run.cjs` or the npm commands above. The launcher selects `APP_ENV`, sets `NODE_ENV` and disables Nx automatic dotenv loading before starting Nx. Avoid bare `nx serve` for environment-specific runs.

HyperCore loads `apps/hyper-core/.env.<environment>` by default. Variables supplied by the process environment take precedence. For a deployment that supplies all settings through environment variables, set `ENV_FILE_ENABLED=false` in the process environment.

Staging and production use `NODE_ENV=production`. Use separate credentials, HTTPS URLs, exact frontend origins and `SESSION_COOKIE_SECURE=true` in the selected environment file or through the deployment environment. Configure trusted reverse proxies before relying on secure cookies behind a proxy. Keep migration credentials out of API/worker environments. Build first, then start compiled JavaScript; do not use a development server for hosting.

Local verification used Node 26.7.0, Nx 24.0.3, NestJS 11.2.8, TypeScript 6.0.3 and disposable MariaDB 11.8.8. Type checking, lint, the production build, repeated infrastructure migration, compiled API startup, session/CSRF/CORS checks, protected Swagger routes and worker failure/lease handling passed. The Nx development serve target could not open its readiness socket in the sandbox. Use the compiled development start command above if your environment has the same restriction.

Hostinger runtime support, persistent storage, worker execution and deployed staging database access still require verification. The 15 legacy entities are mapped. The catalog and schedule APIs require the opt-in Phase 3 database migration. Deployed schema baselining, provider integrations and production readiness remain open.

See the [migration checklist](../../sldc/tasks.md) and [Phase 0 inventory and backup/restore runbook](../../sldc/phase-0/README.md) for migration scope and outstanding deployment evidence. The [Phase 2 runbook](../../sldc/phase-2/README.md) covers the read-only schema baseline. The [Phase 3 runbook](../../sldc/phase-3/README.md) covers catalog endpoints, the additive migration and PHP compatibility rollout.

The [Phases 5–6 runbook](../../sldc/phase-5-6/README.md) covers booking, traveller, charter and promotion APIs, and the write cutover gates.
