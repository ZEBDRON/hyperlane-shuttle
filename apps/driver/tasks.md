# Hyperlane Shuttle Driver App

Build the mobile-first driver workflow in the existing `apps/driver` Angular Nx app. Drivers should be able to sign in, see their assigned trips, find each party’s pickup and drop-off, record passenger attendance, and reach dispatch when something changes. Hyper Core remains the source of truth for bookings, trip assignments, and attendance.

## 1. Driver access

- [x] Use `ShuttleAuthClient` with a dedicated phone OTP sign-in page. Replace the generic post-login booking list with the driver’s trip schedule. Add a protected trip-detail route, a profile view, and sign-out.
- [x] Allow active, provisioned `driver` accounts only. Keep registration closed. See the [driver app guide](README.md) for provisioning, phone verification, deactivation, and trip and vehicle assignments.
- [x] Restore the session on refresh through `/auth/me`. Use credentialed API calls and the existing CSRF handling for writes. Handle expired sessions, inactive accounts, wrong roles, and direct links to unassigned trips.
- [x] Require current assignment for driver trip reads and retain assignment checks on existing booking reads and attendance writes. Clear displayed trip data on sign-out, session expiry, or assignment revocation detected on refresh. Apply the same behavior to passenger data when the manifest is built.

## 2. Assigned trip schedule

- [x] Add assignment-scoped reads at `GET /api/v1/driver/trips` and `GET /api/v1/driver/trips/:tripId/manifest`. Include assigned trips with zero bookings. The read-only manifest shows confirmed booking references and party sizes.
- [x] Default to Today in `America/Vancouver`. Provide date navigation for upcoming assignments and the last 30 calendar days. Sort by service date, departure and trip ID.
- [x] Show route, scheduled and estimated departure, status, vehicle and capacity, and confirmed passenger count. Show an explicit missing-vehicle state and a dispatch link.
- [x] Keep departure times and estimates in Pacific wall-clock time. Verify Pacific midnight and seasonal offset boundaries with the test runner set to Asia/Kolkata.
- [x] Show published trip states `open`, `departed`, `completed`, and `cancelled`. Drafts stay in Admin and the schedule is read-only.

## 3. Booking data in the driver app

| Booking app data or flow                                                                      | Driver app requirement                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scheduled shuttle, origin, destination, and departure                                         | Show the assigned trip in the schedule and manifest with the same route direction, service date, scheduled time, and any departure estimate.                                                                                                                                                         |
| Booking reference and passenger total                                                         | Show the booking number and party size. Support finding a party by booking reference or passenger name on the current trip.                                                                                                                                                                          |
| Named pickup and drop-off points                                                              | Show both stop names on the booking card. Group parties by pickup for boarding and show each party’s drop-off alongside it.                                                                                                                                                                          |
| Custom city-side address                                                                      | Use the address snapshot attached to that booking and prefer it when a custom stop is present. Show the full formatted address and a map action. For named stops, use verified location data when available and keep the stop name visible if a precise pin is unavailable.                          |
| Lead and additional passengers                                                                | Render the booked passenger rows once, including the lead passenger. The normal checkout creates one row per traveller, so a separate booker record must never create an extra seat. Show a manifest discrepancy if a migrated record’s passenger total differs from its available rows.             |
| Passenger and booker contact details                                                          | Provide tap-to-call using an available passenger phone. Handle missing legacy numbers. Use a dedicated driver projection if dispatch approves a booker-phone fallback. Additional passenger email is optional in Booking and can stay outside the driver manifest.                                   |
| Customer notes and child safety acknowledgement                                               | Confirm which operational notes drivers need and expose approved fields through the driver projection. The current driver detail omits customer notes. The stored safety acknowledgement alone does not identify a child, infant, age, or seat requirement.                                          |
| Signed-in, guest, and kiosk bookings                                                          | Include each channel when its booking is confirmed for the assigned trip. A guest’s account verification status has no bearing on boarding eligibility.                                                                                                                                              |
| Booking edits, cancellations, and reschedules                                                 | Refresh the manifest to reflect changed passengers, contacts, stops, trip, or booking status. A move to another trip removes the party from the original manifest. Cancelled and rejected parties cannot check in.                                                                                   |
| Saved passengers, account profile, and Help                                                   | Manifest uses passenger rows from the booking. Saved passengers and customer profile management stay in the customer account. Give drivers a direct dispatch contact action.                                                                                                                         |
| Booking confirmations and trip reminders                                                      | Reuse Hyper Core’s existing outbox and recipient handling for customer communications. Confirm any new driver or customer notifications with dispatch before adding them.                                                                                                                            |

## 4. Trip manifest and attendance

- [ ] Define shared, typed driver DTOs in `libs/api-contracts`. Reuse existing booking projections where appropriate and allowlist driver fields. Return trip details, confirmed parties, passenger attendance, and booking revisions in a consistent response. Include counts for booked, checked in, no-show, and pending passengers.
- [ ] Keep `pending_payment` and `pending_confirmation` out of the boardable count. Agree with dispatch on whether to show a separate pending count or cancelled/rejected notices. Use read-only history for terminal trips or bookings where approved. Keep booking status, passenger attendance, and trip status distinct.
- [ ] Reuse `POST /api/v1/passengers/:id/check-in` with `{ revision, status }`. Drivers can move a pending passenger on a confirmed booking for their assigned trip to `checked_in` or `no_show`. Dispatch handles corrections with a reason. Use the existing attendance audit, actor, and timestamp fields.
- [ ] Confirm the boarding window with dispatch and enforce it in the driver UI and on the server. The current check-in service verifies booking status and assignment and does not enforce trip status or a time window.
- [ ] Prevent duplicate taps and serialize attendance writes within a booking. Each write advances the shared booking revision. Use the returned revision for the next write, and refresh on `409` or an uncertain network response before offering retry. Confirm no-show actions and support a party where some passengers board and others do not.
- [ ] Refresh on opening a trip, after a successful write, on app resume, and on manual refresh. Show when the manifest was last loaded and when the connection is stale. During a connection failure, provide a retry and dispatch fallback. A check-in is complete only after Hyper Core confirms it.
- [ ] Verify the existing driver-scoped `GET /bookings`, `GET /bookings/dashboard`, and `GET /bookings/:id` against the same data-access decisions. The current detail includes passenger phone and email, and excludes booker details, notes, and payment fields. Apply the approved visibility rules to these routes as well.

## 5. Trip operations and dispatch

- [ ] Add a prominent dispatch contact on the schedule and manifest. Verify the call or text destination with operations. Give the driver the trip and booking references they can quote when reporting a missing passenger, an unavailable stop, a delay, or a manifest discrepancy.
- [ ] Define the dispatch correction workflow. Admin booking detail already displays passenger attendance. If dispatch needs to correct attendance from that screen, add a control for authorized roles that uses the existing revision-aware endpoint and requires a reason.
- [ ] Keep trip status read-only for the initial driver release unless dispatch approves driver departure and completion actions. The existing status-write route is Admin-only. If drivers need this, add a driver-scoped write with assignment checks, allowed transitions, audit, and conflict handling. Clarify how unresolved passengers and booking-level completion or no-show status are handled with dispatch.
- [ ] Agree on whether to implement in-app delay reports or offline attendance after the initial release. Implement pickup sequencing and navigation through the phased Maps tasks below. Keep manual dispatch escalation available.

## 6. Mobile UI and delivery

- [ ] Reuse Hyperlane branding, shared auth and toast components, and booking typography where practical. Prioritize the next departure, pickup information, and attendance actions on a narrow screen.
- [ ] Provide readable status labels, large touch targets, keyboard and screen reader access, and clear loading, empty, stale, error, and success states. Test long route names, addresses, and larger parties without horizontal scrolling.
- [ ] Keep manifests out of persistent browser storage, analytics, and application logs. Allowlist operational contact fields and verify responses for both assigned and unassigned drivers.
- [ ] Use the existing environments and deployment scripts. Verify local driver serve on port `4202`, the staging driver origin in the Hyper Core CORS allowlist, and SPA fallback for direct trip links. Build with `npx nx build driver --configuration=staging` and `npx nx build driver --configuration=production`. Smoke-test the staging build with a provisioned driver.

## 7. Maps scope and delivery phases

Build navigation around the locations already selected during booking. A driver selects a booked stop to navigate to it; selecting a stop must not change the customer's booking.

| Phase | Deliverable | Dependency |
| --- | --- | --- |
| 1 | Precise standard stops, resolved booking locations, passenger manifest, and a Navigate button per stop | Location data and driver-scoped API |
| 2 | Persisted trip stop order, grouped parties, pickup/drop-off progress, and next-stop workflow | Phase 1 and attendance integration |
| 3 | Google map preview, route travel estimates, and optional suggested stop ordering | Phase 2 and enabled Google Maps Platform services |

- [ ] Keep each phase independently usable. Phase 1 launches Google Maps for navigation; it does not require an embedded map or route optimization.
- [ ] Preserve the existing estimated-departure editing workflow. Route ETA and the driver's trip departure estimate are separate values; do not overwrite one with the other.
- [ ] Keep stored service dates and times consistent with existing `America/Vancouver` handling. Do not add timezone labels to passenger or driver screens.

## 8. Location data and Admin setup

### Standard stops

- [ ] Extend `shuttle_pickup_points` with a precise navigation reference: Google Place ID where available, a full address, and an exact meeting/entrance location when a place's main pin is insufficient.
- [ ] Support coordinates for an operator-confirmed meeting pin, with source and verification metadata. Separate operator/customer-provided location data from cached Google API content.
- [ ] Add meeting instructions, such as entrance, terminal door, hotel reception, or designated shuttle parking. Keep these distinct from private Admin notes.
- [ ] Add Google Places search and location verification to the Admin pickup-point editor. Show the selected address/pin for review before saving. Support stops belonging to cities and airports.
- [ ] Validate coordinate ranges and Place ID input. Bias search to the relevant location in BC and verify that the selected stop belongs to the intended service area.
- [ ] Populate and verify existing stops, especially the airport pickup and drop-off meeting points. A city or airport name alone is not a verified boarding location.
- [ ] Add the schema migration and update `schema.sql`, backend DTOs, Admin form, and API contracts together. Preserve existing stop IDs and booking references.

### Booking locations

- [ ] Resolve pickup from `pickup_address_id` or `pickup_point_id`, and drop-off from `dropoff_address_id` or `dropoff_point_id`. Preserve the existing requirement of exactly one source per side; report inconsistent legacy records rather than guessing.
- [ ] Reuse booking-linked custom address snapshots in `shuttle_user_addresses`, including the existing `google_place_id`, latitude, and longitude fields. Do not replace a booking's address with a subsequently edited profile address.
- [ ] Define how edits to a shared standard stop affect existing bookings and started trips. Preserve the location/version used for an operational stop once work has started, and make dispatch corrections explicit.
- [ ] Return a consistent resolved location shape: source type and ID, display name, address, Place ID when available, permitted coordinates, meeting instructions, and verification state.
- [ ] Handle missing pins and manually entered addresses. Show a clear unverified-location state; allow an explicit address-based Maps lookup when the full address is available, and provide a dispatch fallback otherwise.
- [ ] Keep pickup/drop-off at booking level for the initial implementation: all passengers in a booking share its stops. Passenger-specific stops require a separate schema and booking-flow change and are outside this scope.

## 9. Driver manifest and stop planning API

- [ ] Extend `GET /api/v1/driver/trips/:tripId/manifest` and shared `DriverManifest` contracts to include stable booking IDs, references, revisions, party sizes, passenger IDs/names, approved phone contacts, resolved pickup/drop-off locations, and relevant operational instructions.
- [ ] Return passenger rows once, including the lead passenger. Do not add the booker as an extra passenger. Show a discrepancy when migrated passenger rows do not match the booked party size.
- [ ] Exclude payment credentials, customer account metadata, private Admin notes, and unnecessary email fields from driver responses.
- [ ] Build stop groups using stable location identity, not display name alone. Group bookings at the same verified stop while preserving booking/passenger membership and separate pickup/drop-off actions.
- [ ] For city-to-airport trips, plan city pickups followed by the exact airport destination. For airport-to-city trips, plan the airport pickup followed by the booked city drop-offs.
- [ ] Define trip-stop records with trip ID, stop ID, location reference/version, pickup or drop-off action, sequence, progress, and timestamps. Link bookings/passengers through membership records rather than comma-separated IDs.
- [ ] Persist stop order and a plan revision. Add assigned-driver reads for the ordered plan and authorized, revision-aware writes for progress. Define whether manual reordering belongs to dispatch only or also to the assigned driver before exposing a reorder control.
- [ ] Recheck assignment, trip state, booking eligibility, and revision on every write. Return conflicts for stale plans or changed bookings and refresh before retrying.
- [ ] Reconcile cancellations, reschedules, new confirmations, address corrections, and reassignment with the plan. Preserve completed events and require explicit handling of changes affecting an active journey.

## 10. Driver stop cards, navigation, and progress

### Phase 1: select a stop and navigate

- [ ] Add a mobile stop list to the trip detail, with pickup/drop-off labels, full location, meeting instructions, grouped passenger names, party sizes, and tap-to-call actions.
- [ ] Make selecting a stop expand its details without changing the booking. Clearly label Navigate to pickup and Navigate to drop-off actions.
- [ ] Build Google Maps URLs using the standard URL API, `api=1`, `travelmode=driving`, and `dir_action=navigate`. Supply the destination and, when available, its Place ID. Use verified coordinates or the full address as appropriate.
- [ ] Omit the origin for current-location navigation. Let Google Maps obtain device location; do not require the driver web app to collect GPS for basic navigation.
- [ ] Open the Maps app where supported and fall back to the browser. Handle route-preview behavior, unavailable navigation, and missing destination information without claiming navigation has started.
- [ ] Navigate one stop at a time instead of relying on a long multi-waypoint URL. Keep passenger names, phone numbers, and booking references out of Maps URLs.
- [ ] On return to the driver app, refresh assignment, bookings, and progress. Opening Maps or returning from it must never automatically mark attendance, pickup, or drop-off complete.

### Phase 2: record the journey

- [ ] Integrate picked-up progress with existing passenger attendance instead of creating a competing boarding state. Add separate dropped-off events/status with actor and timestamps; attendance `checked_in` is not evidence of drop-off.
- [ ] Support individual progress within a party and multiple parties at the same stop. Completing one party must not complete everyone at the stop.
- [ ] Allow a stop to resolve only when its required passenger actions are resolved. Handle no-shows and cancelled parties explicitly; do not treat them as picked up or dropped off.
- [ ] Highlight the next outstanding stop and offer Navigate to next stop. Keep the driver in control of progression.
- [ ] Define permitted trip states and boarding/drop-off windows with dispatch, and enforce them on the server. Keep terminal trips read-only except for authorized corrections.
- [ ] Prevent duplicate submissions; make progress writes idempotent and revision-aware. Record a success only after the server confirms it. Refresh after an uncertain response instead of blindly replaying a write.
- [ ] Keep canonical booking stops unchanged. If dispatch needs an operational location correction, create an audited action with actor, previous/new location, timestamp, and an explicit decision about customer notification and booking updates.

## 11. Embedded map and route suggestions — Phase 3

- [ ] Enable Maps JavaScript API for the optional in-app map, Places API for location selection, and Routes API for route calculations. Google Maps URLs alone do not need an API key.
- [ ] Use a browser key restricted to the intended app origins and APIs. Keep server routing credentials in Hyper Core and apply supported server/API restrictions. Configure development, staging, and production separately.
- [ ] Add an overview map with verified pickup/drop-off markers, selected-stop details, and route preview. Keep the stop list usable when map loading fails.
- [ ] Request device location only when needed for an in-app route preview, with a clear permission action and a fallback when permission is denied or location is unavailable.
- [ ] Call Routes API from Hyper Core with narrowly requested response fields. Return required route geometry, per-leg distance/duration, and calculation time to the authorized driver.
- [ ] Add optional intermediate-waypoint optimization with fixed endpoints. Preserve pickups before their related drop-offs, completed stops, dispatch ordering constraints, and any promised pickup windows. Do not use simple waypoint reordering when it cannot satisfy these constraints.
- [ ] Present optimized order as a suggestion for review. Persist an accepted order with a plan revision and audit; do not silently reorder an active journey.
- [ ] Distinguish traffic-based arrival estimates from scheduled pickup commitments. Define dwell times and refresh frequency before showing per-stop ETAs.
- [ ] Set quotas, billing alerts, and request limits. Avoid recalculating on every render or refresh, and handle API failures without losing the saved stop plan.

## 12. Maps data handling and verification

- [ ] Review current Google Maps Platform terms before implementation. Place IDs can be retained; other Google-derived data must follow the applicable storage, refresh, attribution, and deletion rules. Do not assume coordinates or route responses may be stored indefinitely.
- [ ] Track location provenance and fetched/expiry timestamps for API-derived content. Refresh or delete it according to the applicable service policy; keep independently supplied operational data distinguishable.
- [ ] Include required map/Places attribution and update the app's relevant privacy disclosures. Do not send passenger contact details to mapping or analytics services.
- [ ] Keep the current assignment checks for every manifest, plan, and progress endpoint. Clear passenger/stop details on logout, session expiry, or reassignment; do not persist manifests in browser storage.
- [ ] Test navigation URL construction, missing/invalid destinations, custom-address precedence, standard-stop grouping, and both route directions.
- [ ] Test solo and multi-passenger bookings, shared pickup stops, different drop-offs, no-shows, cancelled/rescheduled bookings, and partially completed parties.
- [ ] Test stale revisions, duplicate taps, uncertain network responses, and driver reassignment during navigation. Verify that a stale browser cannot write progress after losing the trip.
- [ ] Test on Android and iOS with and without Google Maps installed, denied location access, long addresses, narrow viewports, and return-to-app refresh.
- [ ] Run relevant API and Angular checks, validate schema migration compatibility, and smoke-test staging with an assigned driver and representative verified stops before production rollout.

### Maps acceptance checklist

- [ ] A driver opens an assigned trip and sees the correct confirmed passengers and exact booked pickup/drop-off locations, including custom address snapshots.
- [ ] Shared locations appear as grouped stops without losing individual booking references or passenger counts.
- [ ] Navigate opens the selected location in Google Maps, with a browser/dispatch fallback where appropriate, and never changes boarding progress by itself.
- [ ] City-to-airport and airport-to-city journeys use the correct airport meeting point and city-side stop order.
- [ ] Pickup and drop-off progress agrees between the driver and backend after refresh; boarding, booking status, and trip status remain separate.
- [ ] Reassignment, cancellation, and address changes are handled without allowing stale writes or silently changing completed work.
- [ ] Missing map data and Google API failures do not block access to the passenger manifest or dispatch contact.
- [ ] Phase 3 route suggestions respect operational constraints and require acceptance before changing the saved order.

## Acceptance checklist

- [ ] An operator assigns a driver and vehicle in Admin. The driver signs in and sees only assigned trips, including a trip without bookings, with the same service date and departure as Booking.
- [ ] Signed-in, guest, and kiosk bookings appear correctly after dispatch confirmation. A card payment awaiting confirmation and a zero-value request awaiting confirmation cannot be boarded.
- [ ] A named stop and a custom address show the correct pickup and drop-off in each route direction. Check a solo passenger, a party with additional passengers, a missing legacy phone, and a party with a mismatched legacy passenger count.
- [ ] A driver records individual attendance for a party using successive revisions. Verify duplicate taps, stale revisions, a delayed response, a lost connection, and a dispatch correction. Admin and the driver manifest agree on attendance after a refresh.
- [ ] Customer edits and Admin changes appear after refresh. Verify cancellation, reschedule, vehicle reassignment, trip cancellation, and driver reassignment while a manifest is open. Attempt a direct URL and an attendance write as an unassigned driver.
- [ ] Verify on a narrow mobile viewport and desktop. Check local and staging sign-in, logout, credentialed requests, service-date boundaries, and that driver responses provide only operational data.

## Source files

- [Booking app guide](../booking/README.md), [booking flow](../booking/src/app/booking-page.ts), and [booking API](../booking/src/app/booking-api.ts)
- [Existing driver routes](src/app/app.routes.ts) and [shared shuttle auth](../../libs/shuttle-auth/src/index.ts)
- [Booking reads](../hyper-core/src/app/modules/auth/booking-access.controller.ts), [booking and attendance writes](../hyper-core/src/app/modules/bookings/bookings.service.ts), and [schema](../hyper-core/database/schema.sql)
- [Admin API](../hyper-core/src/app/modules/admin/README.md) and [deployment scripts](../../scripts/README.md)

## Google Maps reference documentation

- [Maps URLs: cross-platform directions and navigation](https://developers.google.com/maps/documentation/urls/get-started)
- [Routes API: optimize intermediate stop order](https://developers.google.com/maps/documentation/routes/opt-way)
- [Places API: storage, caching, and attribution](https://developers.google.com/maps/documentation/places/web-service/policies)
