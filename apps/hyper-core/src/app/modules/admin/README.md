# Admin API

Admin HTTP entry points live in `modules/admin` under `/api/v1/admin`. Booking/customer HTTP controllers remain in their existing modules. `AdminModule` imports shared authentication, catalog and booking command services; it does not duplicate password verification, sessions, capacity accounting, payment rules or notifications.

## Authentication

Admin sign-in uses Google only. Verified Google identities must match an existing active admin account. Staging and production accept only `@hyperlane.ca` Google Workspace accounts and `sebinalb@gmail.com`. Development also accepts other verified Gmail and Workspace accounts. Password login cannot authenticate admins through either the admin or shared auth namespace.

Allowed roles: `super_admin`, `airport_admin`, `dispatcher`, `read_only`. Read-only users can view data but cannot mutate it. Account activation is restricted to super admins. Session validation reloads the account on each request, so account deactivation and password-version changes still revoke access.

1. `GET /api/v1/admin/auth/csrf` with credentials; keep the session cookie and returned `csrfToken`.
2. `POST /api/v1/admin/auth/google/start` with the cookie, `X-CSRF-Token`, and an allowed `Origin`. Redirect to the returned Google URL, then submit the returned code/state to `POST /api/v1/admin/auth/google/callback`.
3. Use the **new** CSRF token returned by login for subsequent writes.
4. `GET /api/v1/admin/auth/me` restores a session; `POST /api/v1/admin/auth/logout` destroys it and clears the cookie.

The existing Hyper Core account-session cookie is intentionally reused. The namespace separates API ownership and authorization, not cookie storage. The admin client has no OTP or self-registration route. The existing customer login and booking routes remain compatible.

Successful admin Google sign-in sets a persistent cookie valid for 15 days. The MySQL session store uses that cookie's expiry, and the server enforces a fixed 15-day deadline from sign-in. Activity does not extend that deadline. Logout, account deactivation, and role/access changes can end the session earlier. Driver sessions also last 15 days; customer sessions continue to use `SESSION_TTL_SECONDS`. Existing admin sessions receive the longer lifetime on their next sign-in.

## Endpoints

All endpoints below require an admin session except CSRF bootstrap and login. All writes use the existing global CSRF/origin middleware. Pagination accepts `page` (1–1000) and `pageSize` (1–100); reads return `{ items, total, page, pageSize }`.

| Method | Path relative to `/api/v1/admin` | Access / behavior |
| --- | --- | --- |
| GET | `/auth/csrf` | Session-bound CSRF bootstrap |
| GET | `/auth/google` | Google sign-in availability |
| POST | `/auth/google/start` | Begin session-bound Google sign-in |
| POST | `/auth/google/callback` | Verify code/state and authenticate an allowed active admin |
| GET | `/auth/me` | Current admin profile |
| POST | `/auth/logout` | End admin account session |
| GET | `/dashboard` | Summary, status distribution, next 5 trips, next 6 bookings, missing assignments |
| GET | `/bookings` | Paginated booking search including passenger names, contacts, dates and revision |
| GET | `/bookings/:id` | Shuttle booking detail with passengers, departure and pickup/drop-off |
| PATCH | `/bookings/:id/status` | Writers only; `{ revision, status, reason? }`; reason is optional (up to 500 characters) |
| GET | `/catalog/:resource` | Admin catalog, including inactive records and staff assignments |
| POST | `/catalog/:resource` | Writers only; existing resource-specific validated creation payload |
| PUT | `/catalog/:resource/:id` | Writers only; existing resource-specific validated update payload |
| PATCH | `/catalog/trips/:id/status` | Writers only; `{ status }`; updates only trip status and enforces lifecycle transitions and the booked-trip draft restriction |
| POST | `/catalog/trips/import` | Writers only; `{ trips: TripInput[] }`, 1–500 new trips; validates active resources, rejects duplicate departures, and creates the entire batch in one transaction |
| GET | `/drivers` | Paginated driver IDs, names, phone numbers, and active status; no credentials |
| GET | `/accounts` | Superadmin only; administrator directory with `q`, `role`, `active`, `page`, `pageSize`; default 15 rows |
| POST | `/accounts` | Superadmin only; `{ fullName, email, role }`; authorize an approved Google email as an active administrator |
| PUT | `/accounts/:id` | Superadmin only; `{ role, active }`; manage access and invalidate sessions when changed |
| PUT | `/accounts/:id/active` | Superadmin only; legacy activation for admins, drivers and customers; administrator safeguards still apply |

Catalog resources: `locations`, `airports`, `cities`, `stops`, `vehicles`, `trips`. Existing `/admin/catalog` and `/admin/accounts` URLs are unchanged; their controllers have moved into this module and are registered only here.

### Booking filters

Bookings and the trip catalog default to `page=1&pageSize=15`. Responses contain `items`, `total`, `page`, and `pageSize`; totals use the same filters as the rows. Trip catalog filters include `trip_date`, `city_id`, `status`, `assignment` (`driver` or `vehicle` for missing assignments), and `q` (route, trip ID, driver, or vehicle). All filtering happens before `LIMIT`/`OFFSET`.

`GET /admin/bookings` accepts:

- `q`: literal, case-insensitive search over booking number, passenger name, email, airport name and city name; maximum 200 characters.
- `date`: exact service date, `YYYY-MM-DD`.
- `serviceMode`: optional compatibility value `shuttle`; other values are rejected. No service-mode column is queried.
- `status`: `pending_payment`, `pending_confirmation`, `confirmed`, `rejected`, `cancelled`, `completed`, `no_show`.
- `cityId`: destination city positive numeric ID, represented as a string.
- `tripId`: exact trip positive numeric ID, represented as a string. Applies to both the result count and paginated bookings.
- Standard `page` and `pageSize`.

Example: `/api/v1/admin/bookings?status=pending_confirmation&serviceMode=shuttle&q=Olivia&page=1&pageSize=25`.

Queries bind all values. Literal `%`, `_`, and quotes in a search are not SQL syntax or wildcard instructions. Count and page use one repeatable-read transaction. Bookings are limited to the shuttle service; dates and endpoints come from the scheduled trip. Retired private charter parent records are excluded by requiring a scheduled trip.

### Dashboard scope

`GET /admin/dashboard` accepts `date` and `serviceMode`. Without a date, booking status counts cover all dates and the trip/passenger summary uses the current **America/Vancouver** service date. With a date, booking and trip/passenger counts use that date. The service filter applies to bookings and passengers; scheduled trips remain the shuttle operational catalog. The response includes `serviceDate`, `timeZone` and `bookingScope` to make that distinction explicit. All dashboard queries use one repeatable-read transaction. Draft/cancelled trips are excluded; passengers include pending-confirmation, confirmed and completed bookings only.

### Writes and prerequisites

The Bookings table supports inline status changes; the review dialog also accepts an optional reason. Blank or omitted reasons are stored as NULL while retaining the status audit entry. Status changes delegate to `BookingsService.status`: revision checking, payment verification, allowed transitions, trip locks, seat capacity, audit entries and notifications are preserved. A stale revision returns HTTP 409. The client retries only a middleware `CSRF_INVALID` response, never a permission failure, conflict or generic failure.

Use the existing deployed Hyper Core schema, including booking revisions, unified locations, sessions and authentication tables. This module creates no new tables or seed accounts. Authorized administrator creation inserts an identity and an administrator together, with an unusable password placeholder for Google-only access. Configure existing database/session settings, include `http://localhost:4201` in development `CORS_ORIGINS`. Booking writes are available by default and remain subject to authentication and authorization. Production origins must match the deployed admin app.

## Verification

From the repository root:

```sh
node --test apps/hyper-core/tests/admin*.test.cjs
npx tsc -p apps/hyper-core/tsconfig.app.json --noEmit
npx ngc -p apps/admin/tsconfig.app.json --noEmit
```

Tests load actual TypeScript services/controllers, exercise DTO validation and role metadata, check session creation and PHP bcrypt compatibility, validate SQL parameter binding, compile the Nest module, and inspect registered routes without listening on a port. SQL execution uses test doubles; production MySQL integration, browser cookie/CORS behavior and real payment/notification delivery require a running configured environment.

Airports and cities are types in `shuttle_locations`. Their catalog endpoints are filtered aliases; the admin app reads the unified `locations` catalog. Location type is immutable, and cities can select an associated airport for kiosk eligibility.

Trip forms and payloads use only `from_location_id` and `to_location_id`. The backend joins unified locations for endpoint types, city and direction; those values remain in read responses but are not stored on trips. Creating a trip requires an airport/city pair, and location types are immutable.

Admin Google sign-in is described in the [Hyper Core setup guide](../../../../README.md#admin-google-sign-in). It uses existing active admin accounts and permissions, with Google as the sole sign-in method. Enable it through backend OAuth configuration; no admin registration or schema migration is added.

Administrator mutations lock the directory in ID order and recheck the acting superadmin in the transaction. The last active superadmin cannot be demoted or deactivated, and self role/access changes are blocked. Existing customer/driver identities cannot be converted into administrators. Duplicate administrator emails are rejected; orphan admin identity records can be completed without changing their account kind. Role/activation changes rotate the authentication revision so existing sessions are rejected. Creation sends no invitation or notification.

## Location/pickup map data

Apply `database/migrations/20261214-catalog-map-locations.sql`, `database/migrations/20261217-location-coordinate-cache.sql`, and `database/migrations/20261224-pickup-point-coordinate-cache.sql` to existing databases before deployment. `schema.sql` includes the new fields for fresh installations.

Catalog location, airport/city alias, and pickup-point writes accept a nested `map`:

- Google location or pickup-point selection: `{ "map": { "placeId": "GOOGLE_PLACE_ID", "latitude": 54.05, "longitude": -128.65 } }`. A Place ID alone is also accepted.
- Independent meeting pin: `{ "map": { "latitude": 54.05, "longitude": -128.65 } }`.

Coordinates must be paired numeric values in valid ranges. Hyper Core rounds coordinates to eight decimal places. New entries and legacy records without map data reject saves until a map reference is supplied. An update omitting `map` preserves an existing saved reference; a supplied reference replaces the previous one and clears obsolete fields. Catalog reads return `google_place_id`, `latitude`, and `longitude` (nullable). Google coordinates on locations and pickup points expire after 29 days. Catalog reads omit expired coordinates and the outbox worker or cron clears them from the database. A write with the same Place ID and no coordinates preserves the existing expiry. A manually entered pin has no Google cache expiry. A city's reference does not serve as a fallback pickup location.

`GET /api/v1/driver/trips/:tripId/navigation` exposes confirmed bookings' resolved pickup/drop-off references only after validating the current driver assignment and trip visibility. The response contains `{ trip, bookings: [{ bookingId, bookingNumber, pickup, dropoff }] }`; each location is `{ name, placeId, latitude, longitude }` or null. Booking-linked custom addresses take precedence over standard points; missing stops are not replaced with the parent city/airport. This prepares navigation data for the Driver UI; it does not implement routing, stop sequencing, or location corrections.
