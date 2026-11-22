# Phases 5–6 booking, addresses, travellers, charters and promotions

> Historical migration runbook: the enable/disable switches described here have been retired. Use the current [Hyper Core runtime configuration](../../apps/hyper-core/README.md#normal-runtime-configuration).


HyperCore calculates quotes and stores booked prices, booker contacts, traveller snapshots and saved passenger profiles separately. Bookings can be opened by database ID or existing public booking number after authorization. The public reference is an identifier and access still requires an authorized session.

| API under `/api/v1` | Purpose |
| --- | --- |
| `POST /bookings/quote`, `POST /bookings` | Quote and create a scheduled shuttle or private charter. Create requires an `Idempotency-Key`. |
| `GET /bookings`, `GET /bookings/dashboard`, `GET /bookings/:id` | Scoped list, status counts and details including passengers and address snapshots. |
| `PATCH /bookings/:id`, `POST /bookings/:id/reschedule` | Edit booking contacts or move a scheduled booking within the same route and stop types. |
| `PATCH /bookings/:id/charter` | Dispatch amendment of the requested departure and addresses. The route, passenger count and price remain fixed. |
| `PATCH /bookings/:id/status` | Dispatch state transition or explicit reactivation, with reason and audit trail. |
| `PATCH /passengers/:id`, `POST /passengers/:id/check-in` | Edit traveller details or record attendance. Attendance is separate from payment. |
| `GET/POST /saved-passengers`, `PATCH/DELETE /saved-passengers/:id` | Own saved traveller profiles. |

Booking and passenger edits accept the booking `revision` from detail. A stale edit returns 409. Assigned drivers can check in a confirmed manifest passenger or mark them no-show. Dispatch corrections require a reason. Read-only staff retain read access. Owners and dispatch may edit an upcoming booking within policy. The API keeps historical amounts on edits, rescheduling and amendments. The server computes quotes in CAD cents, applies eligible promo discounts and then rounds 5% GST on the discounted amount. Chartered trips retain the four-passenger limit and the existing Kitimat and Prince Rupert prices.

The transaction locks the old/new trips in ascending ID order and counts occupied seats from pending payment, pending confirmation and confirmed bookings. A promo row is locked before counting and reserving usage. Only bookings with positive discounts consume a use, and cancellation or rejection releases it. Reactivation revalidates eligibility and availability. Staff creation uses the same API and can pass `ownerId`. Card checkout and the dedicated kiosk endpoints are Phase 7 work. The enabled payment choices here are free, staff invoice/manual, and customer manual when explicitly configured.

## Staging rollout

Run from the repository root. Take a verified Phase 2 baseline, resolve Phase 0 integrity findings, and pause legacy booking writers and reminder jobs for the schema change and reconciliation.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
npm run hyper-core:build
# Supply staging migration credentials separately first.
HYPER_CORE_CATALOG_MIGRATION=true HYPER_CORE_BOOKINGS_MIGRATION=true node apps/hyper-core/scripts/run.cjs migrate staging
node apps/hyper-core/scripts/run.cjs baseline staging
```

The migration rejects conflicting custom references, missing or duplicate charter extensions, and invalid passenger counts. It backfills direct custom address and charter booking IDs, updates valid but inconsistent passenger totals with an audit record, changes historical `pending_payment` attendance to `pending`, and reconciles promo counters against bookings while keeping historical promo text and prices. Compare seat counts, row counts, money totals and audit records with the baseline. Legacy point wrappers and enum variants stay in place during compatibility.

Apply the [PHP reader compatibility patch](php-booking-compatibility.patch) in the separate PHP checkout after the additive migration. It updates the shared receipt/notification query, driver, admin, dashboard and API readers, and makes PHP charter creation populate both IDs. It was checked against the sibling checkout and remains unapplied there.

Use `BOOKING_WRITES_ENABLED=true` only after legacy PHP booking, kiosk and admin write entry points are disabled or share the same transaction rules. Until then PHP stays authoritative for mutations. Phase 7 card/kiosk deployment and receipt smoke tests are separate cutover gates. The patch keeps historical reads available, but PHP mutation forms may assume wrapper IDs and must not write directly linked HyperCore bookings. Leave the app in read-only mode if those preconditions are unmet.

After every charter reader/writer has switched, repeat the integrity audit and add `HYPER_CORE_CHARTER_PRIMARY_MIGRATION=true` to the migration command above. This makes `booking_id` the extension primary and foreign key while preserving the legacy extension ID and booking number. Keep legacy wrappers and old enum values until all remaining consumers are verified for removal.

Local verification used disposable MariaDB with synthetic records. It covered legacy wrapper and charter backfills, BIGINT address precision, quote rounding, last-seat concurrency, idempotent retries, revision conflicts, rescheduling without repricing, attendance authorization, charter amendments and promo release/reactivation.
