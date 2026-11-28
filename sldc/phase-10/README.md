# Phase 10 deployment and cutover

> Historical migration runbook: the enable/disable switches described here have been retired. Use the current [Hyper Core runtime configuration](../../apps/hyper-core/README.md#normal-runtime-configuration).


## Build the API release

Run from the Nx workspace root. Install the committed workspace lockfile, then build only HyperCore.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
npm ci
npm run hyper-core:build
```

Use `dist/apps/hyper-core` as the API release. The webpack build generates its own runtime `package.json` and `package-lock.json`. Keep these together with `main.js`, `worker.js` and any emitted assets. PDFKit's standard fonts are part of its installed package. The bundled workspace libraries require no separate install.

To verify the release locally, copy that directory to a fresh location outside the workspace so Node cannot resolve modules from the workspace. From the copied directory run `npm ci --omit=dev`, supply the staging settings below against a disposable database, then start it with `node main.js`.

## Deploy to staging on Hostinger

| Setting | Value |
| --- | --- |
| Build root for a repository deployment | Workspace root `./` |
| Build command | `npm run hyper-core:build` |
| API output | `dist/apps/hyper-core` |
| Runtime directory and entry | In the release directory, run `node main.js`. If the host expects a workspace-relative entry, use `dist/apps/hyper-core/main.js`. |
| Runtime dependency install for a prebuilt release | `npm ci --omit=dev` from the release directory |
| Worker command | `node worker.js` from the same release directory, in a separately supervised process |

Confirm the plan supports a Node application, the required Node version, access to staging MariaDB, a writable persistent log path and a supervised worker. Use a compatible Node 24 patch when building Angular on Hostinger. Angular 22.2 requires at least 24.15.0 on that major. If the managed environment cannot meet the requirements, build off-host and use a runtime that can supervise the API and worker. [Hostinger Node deployment](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) · [Monorepo settings](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/) · [Node versions](https://www.hostinger.com/support/how-to-select-the-node-js-version-for-your-application/)

Set `APP_ENV=staging`, `NODE_ENV=production` and `HYPER_CORE_APP_ROOT` to the absolute path of a private server directory containing a readable `.env.staging` file. Use [the staging template](../../apps/hyper-core/.env.staging.example) to populate that file. Host-injected variables override values in the file, which is still required. Accept the host-assigned `PORT`, use the actual HTTPS URLs, set exact `CORS_ORIGINS` and configure `TRUST_PROXY_HOPS` for the verified ingress topology. Keep secure cookies enabled. Set `RELEASE_ID` to the revision and `LOG_FILE` to an absolute persistent path outside the release. Verify that logs survive a redeploy and that a browser session survives an API restart. Preserve the session secret across restarts. Keep schema setup credentials separate from the API and worker.

Start with booking writes, Stripe checkout, kiosk, worker, notifications, reminders and payment reconciliation disabled. Keep the staging release isolated from production data and recipients. `BOOKING_WRITES_ENABLED` guards booking mutations. Catalog and account mutations have their own authorization, so restrict staging access until their ownership is assigned.

For a fresh staging database, initialize an empty MariaDB database once with [database/schema.sql](../../apps/hyper-core/database/schema.sql). For a populated PHP database, follow the [Phase 0 backup procedure](../phase-0/README.md) and audit its schema against the release. The phase-specific upgrade commands describe the earlier rollout tooling, which is available in Git history. Apply the required PHP compatibility patches in the PHP repository and verify the legacy readers before switching writers.

From a workstation, check both health endpoints over public HTTPS.

```sh
curl -fsS https://api-staging.hyperlane.ca/api/v1/health/live
curl -fsS https://api-staging.hyperlane.ca/api/v1/health/ready
```

Readiness checks database connectivity. Verify schema setup and a session round-trip separately. During staging review, enable `DOCS_ENABLED=true` and use the protected `/api/v1/docs-json` endpoint to inspect the generated OpenAPI contract. Keep its bearer token private.

## Connect and smoke-test the clients

The booking, admin and driver applications already use the versioned HyperCore REST API. Check the selected [Angular environment files](../../README.md#angular-environments), build each app using the `staging` configuration, and deploy its static `dist/apps/<app>/browser` directory separately from the API. From each site's browser devtools, verify the API host, credentialed requests, preflights and the expected secure session cookie. Add a PHP route adapter only after identifying the actual consumer and required contract.

| Workflow | Staging acceptance |
| --- | --- |
| Access | Public catalog loads. Anonymous calls to protected endpoints return 401. A wrong role, unrelated customer or unassigned driver cannot access another booking or manifest. Foreign-origin and missing-CSRF writes fail. |
| Booking and kiosk | Create one scheduled booking and one charter, and exercise kiosk bootstrap, checkout resume and reset on a managed device. Verify correct stops, capacity, charter pricing, and session isolation. |
| Concurrency and edits | Submit two independent attempts for the last seat and confirm exactly one reservation. Replay the winning idempotency key and verify it returns the same booking. Submit two edits with the same revision and verify the stale edit returns 409. |
| Payments and receipts | With Stripe test mode, test valid, repeated, expired and late events. Compare booking totals with the specific payment attempt. Verify paid receipt JSON and PDF, and deny unauthorized access. |
| Dispatch and driver | Assign a driver, verify only that driver's manifest, and record attendance. Verify booking changes, notices and audit history. |
| Background jobs | With explicit sandbox recipients, test enabled channels and both configured reminder windows. Restart the worker and check for duplicate sends, stuck leases and failed jobs. |

Record release, database baseline, request IDs, synthetic booking/payment references and results. Obtain staging sign-off before applying the same steps to production.

## Transfer ownership

1. Record the current and target owner for public and kiosk creation, admin booking edits, catalog and account writes, driver attendance, Stripe settlement, dispatch notices, reminders and payment cleanup. Include the route, provider endpoint and scheduler for each workflow.
2. Pause and drain legacy public, kiosk and admin booking mutations together before enabling HyperCore booking writes. Keep shared-inventory writers on one reservation protocol. Switch catalog, account and driver mutation routes to their designated owners as well.
3. Inventory pending PHP-created Stripe sessions. Keep the verified PHP handler responsible for that cohort until each session has settled, expired or been explicitly reconciled. Route HyperCore-created sessions to the HyperCore webhook and reconciliation job using their recorded attempt mapping. Keep unresolved sessions assigned and monitored. Disable old handlers only when the legacy cohort is drained.
4. Stop the corresponding PHP jobs before starting the HyperCore worker for those workflows. Verify the webhook delivery logs, outbox, overdue holds, reconciliation totals and duplicate suppression before reopening traffic.

## Rollback and retirement

Keep the additive schema and compatibility fields through the rollback window. Before a routing rollback, pause the current writer and drain in-flight requests. Restore client routes, writer permissions and job ownership together. Preserve the settlement owner for each open Stripe session until it is drained or explicitly handed off. Validate that PHP can read bookings created by HyperCore before routing them back, and keep PHP mutation forms away from incompatible records. Reconcile new bookings, payments and pending messages against the current database and provider records. Preserve paid records created after the backup.

After reconciliation and rollback expiry, audit production schema and readers again. Only then schedule separately reviewed cleanup of duplicate trip times, any deployed bus dependency, migrated private point wrappers, old charter links and the unused reminder flag and job. Compare booking, passenger, payment and message aggregates with the baseline. Optional fields and tables require a documented feature retirement and archival decision.

## Local release verification

The production webpack build installed from its generated lockfile in a directory outside the workspace. The compiled API passed liveness, readiness and public catalog checks on an injected port against disposable MariaDB. Preflights accepted all three staging origins. A session round-trip with a simulated HTTPS proxy preserved the CSRF token and issued a secure cookie. Anonymous booking and docs requests were rejected, a foreign-origin write failed, and authenticated OpenAPI export returned 39 paths. File logging, PDFKit's standard fonts, and worker startup with job processing disabled also passed.

All three Angular apps passed template compilation. The full staging bundle builds failed locally, with an esbuild deadlock reported on retry. Verify the bundles in the deployment build environment before staging sign-off. Deployed HTTPS ingress, durable storage, provider callbacks, browser flows and worker supervision also require staging verification.
