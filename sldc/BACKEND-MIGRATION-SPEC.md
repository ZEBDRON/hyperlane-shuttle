# Hyperlane PHP → Node.js + NestJS backend migration specification

Status: implementation-ready plan; infrastructure and business decisions listed below require resolution before production cutover.
Date: 2026-11-04
Source repository: `/Users/sebinalbert/repos/hyperlane-ca`
Target repository: `/Users/sebinalbert/repos/hyperlane-shuttle`
Target application: `apps/api` (Nx project `api`)

## 1. Objective and scope

Replace the complete business backend in `hyperlane-ca` with a modular NestJS application in the existing Nx workspace. Preserve existing customers, bookings, payments, delivery orders, identifiers, and operational history in MySQL. The Angular `booking`, `admin`, and `driver` applications remain independently deployed consumers of the API.

“Complete backend” includes the shuttle platform, private charters, airport kiosk, airline/client delivery portal, website inquiry/service-request forms, payment processing, receipts, messaging, uploads, and scheduled work. Do not silently restrict this migration to the recently added dashboard APIs.

This specification does not authorize implementation, deployment, production database mutations, provider configuration changes, or new automated test files. Per the user's instruction, do not create test suites as part of this migration unless separately requested. The manual acceptance scenarios below are release criteria, not a request to write tests.

The marketing site's static content can remain on Hostinger. PHP rendering helpers are replaced by Angular/static build behavior where appropriate; they are not business APIs. The final system must not require PHP to execute a business workflow.

## 2. Source inventory and feature parity

Use executable PHP as the current behavior reference, not SQL snapshots alone. `shuttle/bootstrap.php` adds/repairs columns beyond older SQL definitions. The new `shuttle/api/v1/` implementation is local work, not evidence of a deployed API contract.

| Source | Required replacement |
| --- | --- |
| `shuttle/index.php`, `trip-times.php` | Public locations/routes/stops, available dates/trips, fare/promo quote, shuttle booking, private charter booking, passenger records, child-safety acknowledgment, checkout |
| `shuttle/register-user.php`, `login.php`, `admin-login.php`, `verify.php`, `logout.php` | Registration, password login, phone OTP request/resend/verification, account verification, logout |
| `shuttle/dashboard.php`, `api/v1/*.php` | Owner dashboards, filters, booking detail/edit options, rescheduling, custom-address snapshots, booking contacts, passenger edits, saved passengers, profiles |
| `shuttle/admin.php` | Airport/city/stop/route configuration; vehicles; drivers; hotel/corporate accounts; admin roles; trip creation/assignment/status; booking approval/rejection/cancellation; payment recording; promos; group messaging; dashboard metrics |
| `shuttle/driver.php` | Assigned trips/manifests, check-in/no-show, trip departure/completion, profile and password changes |
| `shuttle/kiosk.php`, `includes/kiosk.php`, `KIOSK.md` | YXT kiosk catalog/schedule/quote/checkout/resume/reset, isolated shared-device session, holds and safe payment reconciliation |
| `shuttle/payment-success.php`, `payment-cancel.php`, `kiosk-webhook.php` | Verified checkout reconciliation and signed Stripe webhook processing; URL return alone must never mark payment paid |
| `shuttle/receipt.php`, `templates/*`, receipt assets | Authorized receipt view/PDF, completion receipts, branded emails and reminder templates |
| `shuttle/cron-reminders.php`, `cron/send_booking_reminders.php` | One durable reminder scheduler, retryable delivery, checkout/seat-hold cleanup |
| `shuttle/bootstrap.php`, `includes/custom-addresses.php` | Domain services, schema baseline/migrations, timezone utilities, money, promo calculations, notifications, addresses, payment adapters |
| `portal/index.php`, `logout.php` | Separate portal account authentication and logout |
| `portal/client-dashboard.php` | Delivery creation, own active/completed orders, filters, history and CSV exports |
| `portal/admin-dashboard.php` | Portal users, driver assignment, dispatch notes, billing/GST, password reset, enable/disable accounts, status override, dashboards, search and exports |
| `portal/driver-dashboard.php`, `functions.php` | Assigned deliveries, status history, proof-of-delivery photo, customer notifications, SMTP/SMS/voice adapters |
| `contact.php` | Inquiry and service-request submission and result handling |
| `router.php`, `.htaccess`, `shuttle/.htaccess` | Explicit legacy URL redirects/proxies and API routing |
| `asset-helper.php`, `deploy-version.php` | Build asset/version handling and safe deployment version endpoint |
| `mail-test.php`, `shuttle/admin-reset.php` | Retire public diagnostics/account repair endpoints; replace with restricted operational commands if needed |
| `scripts/deploy*.sh`, `scripts/staging/` | Separate app deployment, migration, backup and rollback runbooks; remove PHP-specific jobs only at final retirement |

## 3. Target architecture and Nx integration

Use a modular monolith, not microservices. One NestJS HTTP application owns domain writes. A worker/CLI entry point in the same project runs scheduled/outbox work separately from HTTP request handling. Avoid introducing Redis as a mandatory Hostinger prerequisite: use MySQL-backed sessions, jobs, leases and an outbox initially.

Suggested structure (existing Angular projects are retained):

```text
apps/
  booking/
  admin/
  driver/
  api/
    src/
      main.ts
      worker.ts
      app/
        auth/                 # shuttle identity
        catalog/              # airports, cities, stops, routes
        bookings/
        charters/
        passengers/
        trips/
        fleet/
        accounts/             # admin, driver, hotel/corporate users
        promotions/
        payments/
        kiosk/
        notifications/
        receipts/
        portal/               # separate portal auth/users/orders/history
        website/              # inquiry/service-request
        jobs/
        health/
        common/               # guards, validation, errors, audit
    migrations/
    assets/                   # approved receipt/email assets
libs/
  api-contracts/              # browser-safe DTO types/enums; no ORM or secrets
  api-client/                 # generated/browser-safe Angular client, optional
```

Keep services in the application initially; extract server-only Nx libraries only where reuse warrants it. Enforce Nx boundaries so Angular cannot import server code, environment secrets, database entities or provider SDKs.

Baseline decisions:

- NestJS with Express adapter and TypeScript; use the Node LTS version supported by both the installed Nx release and selected Nest release. Verify compatibility before installation and pin Node/npm versions.
- MySQL through TypeORM and `mysql2`; explicit table/column mappings, migrations and parameterized queries. Disable automatic schema synchronization in every shared environment.
- Cookie-based opaque server sessions, MySQL session storage, explicit CSRF token and origin checks. Do not put access tokens or credentials in browser localStorage.
- Stripe SDK, SMTP mail adapter, Twilio SMS/voice adapter, WhatsApp adapter, and a server-side receipt renderer. Package receipt templates/fonts/assets with the deployment. Choose a renderer compatible with the actual Hostinger runtime; do not assume Chromium is available.
- Durable MySQL job/outbox polling with bounded retries, leases and unique business keys. No in-process-only timers for essential delivery.

Scaffolding commands, to execute during implementation, not while creating this spec:

```bash
cd /Users/sebinalbert/repos/hyperlane-shuttle
npx nx add @nx/nest@24.0.3
npx nx g @nx/nest:application apps/api --name=api --unitTestRunner=none --e2eTestRunner=none
```

The inspected workspace uses Nx 24.0.3. Recheck it before running the commands and match `@nx/*` versions to the workspace. Confirm the installed generator's options with `--help`; do not scaffold automated tests. Nx documents `nx add @nx/nest` and the application generator in its [Nest integration guide](https://nx.dev/docs/technologies/node/nest/introduction).

Required project targets/scripts: development serve, production build, production start, worker start, migration status/run, and rollback-compatible release packaging. Mutation targets must not be Nx-cached. Set and verify an explicit output path such as `dist/apps/api`; do not assume a generated output path or start entry filename.

## 4. Database preservation and migrations

Retain MySQL and existing table/column names for the first release. Preserve IDs, booking/order numbers, foreign keys, nullable relations, enum meanings, historical amounts and timestamps. Do not merge portal and shuttle identities just because emails match.

Existing shuttle tables:

- `shuttle_users`, `shuttle_user_addresses`
- `shuttle_airports`, `shuttle_cities`, `shuttle_pickup_points`, `shuttle_routes`
- `shuttle_vehicles`, `shuttle_trips`
- `shuttle_promo_codes`, `shuttle_bookings`, `shuttle_private_charter_bookings`
- `shuttle_booking_passengers`, `shuttle_saved_passengers`
- `shuttle_payments`, `shuttle_messages`

Existing portal tables: `users`, `orders`, `order_status_history`.

Before baselining, inspect a staging copy of the deployed schema, including indexes, engine, collation, triggers, enum variants and any extra tables. Neither production schema nor current Hostinger account capabilities were inspected for this spec. Map every discovered table to a module or record an explicit retirement decision.

Use additive, versioned migrations for sessions, OTP challenges, audit events, idempotency records, provider webhook inbox, seat holds if necessary, scheduler leases, outbox and delivery attempts. Use collision-safe `hyperlane_*` names for new cross-domain infrastructure tables. Preserve legacy reminder flags during coexistence and backfill normalized delivery records deliberately.

Requirements:

1. Back up database and uploads and demonstrate restoration on staging before cutover.
2. Baseline the existing database; never run a generated “create all tables” migration against populated production.
3. Separate migration credentials with DDL rights from runtime credentials with only necessary DML rights.
4. No DDL, repair scans, admin creation/password resets or sample-trip seeding during API requests or application startup.
5. Resolve redundant legacy departure representations (`departure_time`, `departure_minutes`, `departure_time_text`) through an explicit migration and preserve consistent writes while PHP still runs.
6. Store/compute new instants in UTC, but preserve legacy local DATE/TIME/DATETIME semantics. Interpret service times in `America/Vancouver`; define behavior for ambiguous/nonexistent DST times. Never reinterpret old local DATETIME values as UTC.
7. Convert money at boundaries using integer cents or decimal arithmetic; never binary float arithmetic. Preserve original receipt amounts rather than recalculating historical payments.
8. Add indexes based on dashboard/schedule/access queries; paginate and avoid per-row detail queries for large lists.
9. Use transactions for bookings/passengers/addresses/promo/payment changes; use an explicit optimistic version or conditional update to reject stale edits with 409.
10. Keep rollback compatibility: no destructive renames, enum removal or column drops until PHP retirement and the rollback window have ended.

## 5. Authentication, permissions and privacy

Model identity as `(realm, userId)`, where realm is `shuttle` or `portal`. Role guards and object-level access must both apply. A portal admin role does not implicitly grant shuttle super-admin access.

Shuttle roles:

| Role | Scope |
| --- | --- |
| `customer`, `hotel`, `corporate` | Their own user-owned bookings, passengers, saved profiles, receipts and profile; no company-wide access inferred from company name |
| `driver` | Trips assigned to their user ID; associated operational manifests/check-ins; own profile/password |
| `read_only` | Shuttle staff dashboard read access; no operational mutations |
| `dispatcher`, `airport_admin` | Existing editable shuttle admin capabilities; no super-admin-only configuration/user administration |
| `super_admin` | Full shuttle administration including airports/cities/stops/routes, promos, privileged staff creation |

The PHP model does not establish airport tenancy for `airport_admin`. Preserve the current staff scope until an explicit airport-assignment model and policy are agreed; do not claim isolation that does not exist.

Portal roles: `client` sees own orders, `driver` sees assigned orders, `admin` manages portal orders/users/billing. Authorize CSVs, receipts, attachment URLs and photos under the same object rules as JSON endpoints.

Session/auth requirements:

- Separate session namespaces/cookies for portal, shuttle and kiosk. Host-only, HttpOnly, Secure in production; SameSite appropriate to the actual same-site deployment; rotate IDs at authentication and privilege changes; support revocation, idle and absolute expiry.
- Preserve password access by verifying existing PHP bcrypt hashes, including `$2y$` compatibility using a vetted implementation. If prefix normalization is required, confine it to verified bcrypt variants; do not blindly rewrite other hash formats. Rehash after successful authentication using the chosen supported policy.
- New password changes require current password or a scoped, expiring administrative reset flow; audit reset actions. Never recreate legacy hardcoded bootstrap passwords or public reset scripts.
- OTPs: cryptographically random six-digit codes, hashed storage, configured expiry, per-account/IP request/verify throttles, bounded attempts, generic account discovery responses, invalidation on resend and atomic single use. Preserve phone/email delivery preference and verification flags without using account verification alone as authorization to sign in.
- Do not import active PHP sessions. Users sign in again at realm cutover. Invalidate outstanding legacy OTP challenges when switching the verifier.
- All cookie-authenticated mutations require CSRF validation. Cross-origin Angular requests include credentials and the explicit CSRF header; configure exact origin allowlists, never `*` with credentials.
- Validate DTOs centrally, reject unknown fields, bound request sizes, normalize email/phone conservatively, and reject object/array input where scalars are expected.
- Kiosk guest checkout must not log into or overwrite an existing customer's profile based on a supplied email/phone. Public guest booking access requires a scoped opaque token; a booking number alone grants no data access.
- Provider webhooks use signature verification rather than browser sessions/CSRF. Trust reverse-proxy headers only from the actual hosting proxy; rate limits must use a trustworthy client address.
- Do not serialize password hashes, OTPs, session IDs, provider secrets, full payment identifiers or internal notes to unauthorized users. Log correlation IDs and redacted domain metadata, not raw bodies containing secrets or passenger data.

## 6. API contract

Canonical base: `https://api.hyperlane.ca/api/v1`. This hostname is proposed, not provisioned. Serve a generated OpenAPI document with DTOs, security schemes, pagination, field types, validation errors and examples. Restrict interactive docs in production. Provide the exported contract for the Angular apps and optionally Postman; installing Postman is unnecessary.

Success: `{ "data": ... }`. Errors: `{ "error": { "code": "BOOKING_CONFLICT", "message": "...", "requestId": "...", "fields": {} } }`. Keep consistent HTTP statuses: 400 malformed input, 401 authentication, 403 forbidden/CSRF, 404 absent or inaccessible object, 409 state/version/capacity conflict, 413 size, 415 media type, 422 validation, 429 throttle, 500 unexpected error, 503 dependency unavailable.

IDs are consistently serialized as strings to accommodate BIGINT values. Amounts use integer `*_cents` fields plus `currency: "CAD"`. Use ISO 8601 offset-bearing instants; service dates remain `YYYY-MM-DD`, with the service timezone explicit. Adapt legacy PHP decimal strings at the compatibility boundary.

### Required route families

| Area | Minimum operations (relative to `/api/v1`) |
| --- | --- |
| Sessions | `GET /session`, `POST /auth/login`, `/auth/logout`, `/auth/register`, `/auth/request-otp`, `/auth/verify-otp`, `/auth/verification/request`, `/auth/verification/confirm`; `PATCH /me`, `/me/password` |
| Public catalog | `GET /airports`, `/cities`, `/routes`, `/pickup-points`, `/trips/availability`, `/trips/available-dates` with route/date/location filters |
| Quotes/create | `POST /quotes`, `/bookings`, `/charters/quotes`, `/charters`; server recomputation and idempotency keys on creation |
| Dashboards | `GET /dashboard`, `/bookings`; filters: service/created date or range, status, payment status, booking number/name/email, trip, pagination and authorized summary counts |
| Booking management | `GET /bookings/:id`, `/bookings/:id/options`; `PATCH /bookings/:id`; `POST /bookings/:id/status-transitions`; `GET /bookings/:id/history` |
| Passengers/profile | `PATCH /passengers/:id`, `POST /passengers/:id/check-in`; own saved-passenger list/create/update/delete |
| Trips/fleet | Staff trip list/create/update, assignments, manifests, status transitions; vehicle and driver list/create/update/activate/deactivate |
| Catalog administration | Authorized airport/city/point/route create/update/activate/deactivate; do not delete referenced history |
| Accounts/promos | Authorized hotel/corporate/staff user administration, role changes, account activation, password-reset issuance; promo create/list/update/disable and server-side eligibility validation |
| Payments | `POST /bookings/:id/checkout`, `/bookings/:id/payment/reconcile`; `GET /bookings/:id/payment`; `POST /webhooks/stripe`; authorized manual payment recording |
| Receipts | `GET /bookings/:id/receipt`, `/bookings/:id/receipt.pdf`; ownership or narrowly scoped expiring receipt token |
| Messaging | `POST /messages`, `GET /messages`, `/messages/:id`; validated trip/status audience, recipient counts and per-delivery outcome |
| Kiosk | Isolated session bootstrap; `GET /kiosk/catalog`, `/kiosk/schedule`; `POST /kiosk/quote`, `/kiosk/checkout`, `/kiosk/resume`, `/kiosk/reset`; scoped payment return reconciliation |
| Portal identity | `/portal/session`, `/portal/auth/login`, `/portal/auth/logout`, own profile/password; separate realm |
| Portal orders | `/portal/orders` create/list/detail, status history, driver assignment, dispatch notes, billing, authorized status transition/override, active/completed filters and CSV export |
| Portal users/files | Admin user create/list/activate/deactivate/reset; private proof-photo upload/download linked to orders |
| Website | `POST /website/inquiries`, `/website/service-requests`; spam controls and mail delivery acknowledgment |
| Operations | `/health/live`, `/health/ready`, safe `/version`; restricted job execution/status commands, not public cron/reset URLs |

Document exact DTOs and methods for each family before implementing its consumers. Sensitive changes use dedicated DTOs rather than generic entity PATCH or mass assignment. Booking creation accepts passenger counts/details, trip/route, stops/custom addresses, contact, promo and safety acknowledgment; it never accepts authoritative price, role, payment result or ownership from the browser.

Provide an explicit compatibility adapter for callers using `/shuttle/api/v1/index.php?route=...` only if they exist. Map each old method/body/response to the new service and preserve its old types/envelope. Do not implement a second business logic path. New Angular clients use canonical REST paths.

## 7. Shuttle and charter business rules

- At least one passenger; adults, children and infants all occupy seats. Validate counts and manifest consistency. Child/infant bookings require the existing safety acknowledgment.
- Validate active route, endpoint ownership of pickup/dropoff stops, upcoming departure, trip status, booking cutoff and active vehicle/capacity on quote and again on commit.
- Standard shuttle base amount = trip fare × passenger count, plus custom-location fees. Existing fees: CAD 10 for Kitimat and CAD 20 for Prince Rupert; snapshot/configure them centrally rather than accept client totals.
- Apply validated promo discounts to the eligible subtotal, cap discount at subtotal, and then apply the existing 5% GST rule. Use a defined cent-rounding policy. Preserve free/manual/invoice semantics and explicit public-manual-payment feature flag.
- Promo validation covers active flag, expiry in the service timezone, type, value, usage limit and atomic usage reservation/release. Admin reactivation must not bypass a usage limit without an explicit audited override.
- Private charter is airport↔city only, maximum four passengers; existing base fares are CAD 150 Kitimat / CAD 300 Prince Rupert, with route validation, requested datetime and free-text pickup/dropoff. Preserve the linked `shuttle_bookings`/`shuttle_private_charter_bookings` relationship. Confirm future-time and dispatch-assignment policy before launch.
- Custom addresses use booking-owned snapshots, BC/city validation, optional Google place ID and optional coordinates; manual address entry remains available. Never overwrite another booking's historical address when editing.
- Owner self-service rescheduling remains on the same route and preserves standard/custom stop type. Reject terminal/departed booking edits. Existing paid totals remain unchanged for equivalent allowed edits; repricing, route changes, seat-count changes or charter amendments require a dedicated reviewed workflow, not silent changes to a paid booking.
- Administrative changes record actor, old/new values, reason and optimistic version. Staff can approve/reject/cancel or record no-show/completion, but payment and booking status remain separate state machines.
- Passenger check-in/no-show is restricted to assigned drivers or authorized staff; a manifest passenger cancellation is not a whole-booking cancellation, seat release or Stripe refund.
- Trip completion atomically completes eligible confirmed bookings, then enqueues completion notices/paid receipts. Prevent cancellation/completion reversals through driver actions; administrative corrections require an explicit audited override.

### Seat reservation and state rules

All booking entry points (public, staff, kiosk and reschedule) must use one inventory service. Lock affected trip rows in stable ID order, recalculate active reservations and hold expiry, then write booking/passenger/hold changes in the same transaction. Transfers lock old and new trips; enforce capacity during reactivation as well as creation. Include bounded deadlock retry. Do not hold database locks while calling Stripe or messaging providers.

Normal booking states: `pending_payment → pending_confirmation → confirmed → completed`. Rejection/cancellation branches are explicit; no-show is operationally recorded. Verified payment only advances a booking from `pending_payment` to `pending_confirmation`; it must not resurrect rejected/cancelled/completed bookings. A late successful payment on a cancelled/expired booking requires reconciliation and a dispatch/refund decision, not automatic confirmation.

Legacy occupancy counts primarily reserve `pending_payment`, `pending_confirmation` and `confirmed`; choose and document treatment of terminal/no-show states consistently. New seat holds expire by explicit timestamp, with a recoverable cleanup job. Cancel/reject/expiry releases inventory and promo reservations exactly once. Browser return/cancel pages alone do not release a potentially paid reservation.

## 8. Stripe and payment migration

Mandatory correction: `shuttle/payment-success.php` currently marks paid from a booking/session return without retrieving and verifying Stripe. Do not port this behavior. Use the stricter kiosk verification approach for all channels.

- Enable raw request-body access and verify Stripe signatures with the correct endpoint secret. Nest documents the required [raw-body configuration](https://docs.nestjs.com/faq/raw-body).
- Verify checkout session ID, booking/reference/metadata, expected amount/currency, provider account/mode and actual paid status. Bind new guest payment reconciliation to a booking-scoped token. Never trust a client-supplied payment status.
- Persist a webhook inbox with a unique provider event ID and processing state; acknowledge only after durable receipt, then process with retries. A receipt row is not proof that processing succeeded.
- Handle at least `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `checkout.session.expired`; define async failure/refund handling before accepting those payment modes. Webhook retries and event ordering must not duplicate side effects or regress state. See [Stripe webhook guidance](https://docs.stripe.com/webhooks).
- Reuse a persisted creation idempotency key across uncertain Stripe timeouts. Record booking/payment intent before provider calls; reconcile responses after timeout rather than create another charge/session.
- Carry forward existing session/intent identifiers and settle pending PHP-created checkouts. Inventory checks must recognize legacy open holds. Route incoming events to one authoritative processor during cutover.
- Setting an admin payment flag is not a provider refund. Keep financial reconciliation records; actual refund execution is a separate privileged, idempotent operation if included later. No new refund product flow is assumed by this specification.
- Missing Stripe configuration fails checkout clearly. Do not mark payment paid or quietly substitute manual payment.

## 9. Kiosk parity

Preserve the server-enforced YXT origin and active Kitimat/Prince Rupert destinations, live database schedules, date/cutoff/capacity checks and current CAD/GST/custom-fee calculations. Keep reusable quote/checkout services beneath the kiosk API.

Use an isolated kiosk cookie and per-transaction opaque token, no public-account session and no customer data persisted in browser storage. Support safe resume/reset and expiry of unpaid checkout sessions; verify/expire with Stripe before freeing a session that might be paid. Retain approximate legacy 31-minute checkout expiry and five-minute recovery for checkout creation without a provider session, but make these explicit configuration and reconciliation rules rather than schedule-GET side effects.

Document frontend integration requirements: 90-second idle warning, 120-second reset, 60-second completion reset, no reset during in-flight checkout and clearing on browser history restoration. Device/browser lockdown remains operational configuration. The kiosk frontend is a route/shell within `booking` unless separately requested; a fourth Angular application is not required by this spec.

## 10. Delivery portal and website parity

Portal users remain separate from `shuttle_users`. Preserve order/customer/company/driver details, bags, delivery preferences, dispatch notes, net/GST amounts, proof photos and complete status history.

Portal statuses: `new`, `assigned`, `picked_up`, `out_for_delivery`, `delivered`. Enforce valid normal transitions; require a reason for admin overrides. Driver writes require current assignment. A driver cannot mark delivered without a valid new or existing proof photo. Keep client-scoped and admin CSV exports/filters; protect CSV cells from spreadsheet-formula injection.

Uploads: validate content/MIME and size, accept approved JPEG/PNG/WebP only, generate non-executable storage keys, keep files outside public executable roots, prevent traversal and authorize downloads. Preserve/import all legacy photo paths with a mapping. Use persistent/object storage, not a disposable deployment directory. Reconcile orphan files after failed transactions.

Retain SMTP, Twilio SMS and voice call behavior used for order creation/status notifications through adapters and the outbox. Portal password reset/activation and billing changes require portal admin permission and an audit trail.

Contact/service-request endpoints validate name/email/message and required service selection, constrain lengths, sanitize email headers, throttle spam, and distinguish accepted-for-delivery from confirmed provider delivery. Existing static forms must be updated or forwarded by a narrow compatibility handler before `contact.php` is retired.

The current three Angular applications do not prove portal UI coverage. Map portal client views into an agreed app route (for example a dedicated `/portal` section in `booking`) and portal staff views into realm-aware admin/driver routes, or retain an adapter until replacement views exist. Do not decommission PHP portal pages before their users have a functioning replacement.

## 11. Notifications, receipts and jobs

Use one transactional outbox for booking request/confirmation/modification/status/completion, reminders, OTP delivery, portal creation/status notifications, group messages and website inquiries. Separate sensitive OTP payload handling from ordinary notification logging; do not persist plaintext codes in generic logs/outbox history.

Durable delivery records include business event key, channel, recipient reference, template version, attempt count, next attempt time, lease, outcome and redacted provider reference. Use provider idempotency when supported; otherwise acknowledge at-least-once delivery and minimize duplicate sends across crash recovery. Never claim exactly-once external email/SMS delivery.

Render branded receipt HTML/PDF with historical payment/booking fields and deploy the required receipt assets. Keep download authorization and temporary link expiry; public booking-number lookup is insufficient. Attachment upload/send limits and audit apply to admin group messages.

Reminder policy requires a deliberate choice: the repo contains both 24h+1h and 24h+2h cron variants. Proposed default: 24h+2h, following `cron/send_booking_reminders.php`; configurable 1h remains available if operations require it. Confirm the active production schedule before enabling Node jobs. Never run both legacy and new schedulers for the same recipients.

Schedule a durable sweep every 10–15 minutes, using UTC due instants derived from service timezone and configurable grace periods. Claim batches with database leases; catch up after downtime, avoid sending after cancellation/completion, retry failed sends, and invalidate/recompute reminder keys after rescheduling. Preserve/backfill sent flags so migration does not resend historical reminders. Apply the same lease/recovery principles to provider reconciliation, hold cleanup, outbox dispatch and file cleanup.

## 12. Hostinger deployment and operations

Deploy four independent products: booking/admin/driver static builds and one running Node API, proposed at `api.hyperlane.ca`. Static web hosting alone cannot execute the backend. Verify the actual plan's Node capability, website limits, database connectivity, process/worker support, writable persistent storage, SMTP/provider egress and scheduler options before committing to a deployment topology.

Hostinger's current monorepo guide says Nx repositories needing the full workspace should keep the build root at `./` and use an app-specific build/output. Configure npm from the committed lockfile and `packageManager`; build only the API, for example `npx nx build api --configuration=production`. Set output/entry/start configuration to the verified artifact rather than assuming `apps/api` is a standalone npm package. See [Hostinger Nx/monorepo deployment](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/).

Package runtime dependencies and assets explicitly: Nest bundles may leave dependencies external. Use the Nx-generated deploy/prune mechanism appropriate to the installed version or a deliberately packaged runtime folder; demonstrate that the artifact starts without workspace dev dependencies. Start with `node <verified-entry-file>` and listen on `0.0.0.0` and the platform `PORT`. Do not use `nx serve` or a development watcher in production.

Choose worker execution based on verified hosting capabilities: a managed independent worker, a single elected in-process poller with durable DB leases, or a Hostinger VPS with separately supervised API/worker processes. A scheduled CLI invocation must be able to load the same release/config and use DB leases. No public unauthenticated job-trigger URL. Do not assume Redis, Docker, persistent local uploads or multiple long-running processes are included in a managed plan.

Required configuration categories (environment variables, never copied PHP secrets):

- Runtime/environment/port, public API and frontend URLs, exact CORS origins, trusted proxy policy, service timezone.
- MySQL connection/TLS/pool settings; separate migration credentials; session secret/rotation and cookie names.
- Stripe secret and endpoint signing secrets, supported currency and payment-method flags.
- SMTP transport/from/reply-to, Twilio SMS/voice, WhatsApp credentials/templates and dispatch recipients.
- Google Places browser key supplied to the frontend with referrer/API restrictions; any server key remains private.
- Durable upload storage, receipt assets, job concurrency/retry/leases, OTP/session limits, reminder policy and logging redaction.

Ship an `.env.example` with names and harmless placeholders only. Do not copy plaintext secrets found in legacy PHP/config files into source, documentation or shared Angular libraries. Provision/rotate real credentials through the hosting environment during implementation.

Operational requirements: `/health/live` reports process liveness; `/health/ready` checks DB and required migration state without revealing credentials. Use structured redacted logs, request IDs, error alerts, failed-job visibility, bounded connection pools, graceful shutdown, backup retention and a release/version identifier. Migrations run once per release under a deployment lock, before application promotion.

## 13. Migration phases and rollback

| Phase | Deliverable and exit condition |
| --- | --- |
| 0: inventory/decisions | Deployed schema and cron/provider/file inventory; Hostinger capability check; agreed reminder/charter policy; backed-up staging copy; explicit endpoint/role matrix |
| 1: foundation | Nx `api`, configuration, migrations baseline, DB mapping, sessions/realms, guards/CSRF, errors, logging, outbox/jobs, OpenAPI and artifact packaging |
| 2: read paths | Catalog/schedule, owner/admin/driver dashboards, booking/manifests/receipt authorization, portal lists/exports; compare staging outputs |
| 3: write paths | Booking/passenger edits, staff catalog/fleet/accounts/promos/trips, assignment and status changes, portal writes/photos, audit/version protection |
| 4: booking/payment | One transactional inventory/quote/create path, charter, public/kiosk checkout, verified returns/webhooks, pending legacy checkout reconciliation |
| 5: operational parity | Notifications/PDFs, reminders/cleanup, portal SMS/voice, contact forms, storage import and compatibility adapters |
| 6: staged cutover | Angular and legacy URL routing, per-domain writer ownership, session re-login, scheduler/provider handover, monitored deployment |
| 7: retirement | All feature/URL/file coverage signed off; PHP jobs/handlers disabled; rollback window closed; remove obsolete code/secrets only afterward |

During coexistence, assign one writer for each aggregate/workflow. Do not run PHP public booking creation and Node booking creation against shared inventory unless both implement the same lock/hold protocol; otherwise fence writes and cut over that entire route/channel together. Read comparison is allowed; dual writes and duplicate provider sends are not.

Cutover sequence: freeze affected writes; drain/reconcile pending requests and provider events; back up; run additive migration; switch the domain's writers and legacy routing; invalidate/reissue sessions; transfer scheduler ownership; reopen writes; monitor reconciliation, delivery and capacity metrics. Maintain access to legitimate pending Stripe sessions created before the switch.

Rollback must switch routing and writer/scheduler ownership together, reconcile Node-created bookings/payments and file mappings, and restore a compatible application release. Do not restore a stale database snapshot over live post-cutover payments. If new schema/state cannot be represented safely in PHP, pause writes and forward-fix rather than force an unsafe rollback.

## 14. Manual acceptance and completion criteria

Do not add automated test files under this specification. During implementation use syntax/type/build checks and document manual staging verification with redacted evidence and results. Do not send real customer notifications or make real charges for verification; use sandbox provider accounts and controlled recipients.

Release acceptance includes:

- Existing password users and OTP users can sign in to the correct realm; sessions/CSRF work from each deployed Angular origin; disabled users and invalid/replayed OTPs are rejected.
- Customer A cannot read/edit Customer B's booking, passenger, saved address or receipt; drivers cannot access unassigned trips/deliveries; read-only accounts cannot mutate; portal/shuttle identities do not cross realms.
- Shuttle, child/infant, promo/free/manual, custom-address and charter quote/create flows preserve defined amounts and tax rounding, route/stop validation and dispatch confirmation semantics.
- Concurrent bookings for the final seat cannot overbook; duplicate create/checkout requests do not create duplicate reservations; reschedule conflicts preserve the old booking atomically.
- Forged payment return, invalid signature, duplicate/out-of-order webhook, provider timeout, expired hold and late successful payment behave safely; paid does not imply confirmed.
- Kiosk reset/resume/idle behavior leaks no prior passenger data and never releases a paid hold blindly.
- Admin configuration, accounts, assignments, booking status/payment recording, messaging and manifests are available; privileged overrides are audited.
- Portal create/assign/update/billing/export workflows work; delivered requires a valid photo; clients/drivers cannot escape their scope; historical photo links remain usable through authorized access.
- Receipts match recorded amounts; reminders run once per policy/event, survive restarts and stop after cancellation; notification failures remain retryable and visible.
- Legacy QR links, payment URLs, forms and required bookmarks resolve intentionally; public mail-test/admin-reset behavior is retired; no business workflow still requires PHP.
- Backup restoration, independent app deployment, durable file storage, worker recovery and rollback are demonstrated in staging. Record unresolved failures as release blockers rather than claiming parity.

## 15. Decisions and facts to resolve before production

These are implementation checkpoints, not reasons to delay drafting/scaffolding:

1. Exact Hostinger plan/runtime, Node version, database host permissions, durable storage and worker execution model.
2. Actual production schema drift, data volume and active PHP routes/consumers; the local source is not proof of deployment.
3. Active 24h+1h versus 24h+2h reminder schedule and delivery channels; proposed default is 24h+2h.
4. Private charter time/assignment/cancellation handling and any repricing/refund policy beyond current behavior.
5. Airport-admin scope and whether genuine per-airport tenancy is required.
6. Portal client UI destination and realm-aware frontend navigation within the existing three Angular apps.
7. Live Stripe sessions/webhook ownership, receipt link lifetime, upload retention and mail/SMS/voice/WhatsApp configuration.
8. Maintenance window, cutover ordering, rollback duration and operational acceptance owner.

## 16. Implementation handoff

Work in `hyperlane-shuttle` and use this specification as the full scope. First inspect that repository's current instructions and state; preserve existing Angular applications and changes. Deliver in the phases above. Keep a parity checklist mapped to the source inventory, export the OpenAPI contract, and document environment/deployment/migration commands. Do not install every proposed dependency blindly; verify current package/runtime compatibility and Hostinger constraints. Do not create automated tests unless the user changes the instruction. Do not deploy or mutate production as a side effect of implementation.

Primary references checked when drafting: [Nx Nest integration](https://nx.dev/docs/technologies/node/nest/introduction), [Hostinger Node deployment](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/), [Hostinger monorepos](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/), [Nest raw body](https://docs.nestjs.com/faq/raw-body), [Stripe webhooks](https://docs.stripe.com/webhooks). Recheck version/hosting details during implementation.
