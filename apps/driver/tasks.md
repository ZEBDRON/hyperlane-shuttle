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
- [ ] Agree on whether to implement in-app delay reports, pickup sequencing, or offline attendance after the initial release. Keep the first release usable with manual dispatch escalation and confirmed online attendance.

## 6. Mobile UI and delivery

- [ ] Reuse Hyperlane branding, shared auth and toast components, and booking typography where practical. Prioritize the next departure, pickup information, and attendance actions on a narrow screen.
- [ ] Provide readable status labels, large touch targets, keyboard and screen reader access, and clear loading, empty, stale, error, and success states. Test long route names, addresses, and larger parties without horizontal scrolling.
- [ ] Keep manifests out of persistent browser storage, analytics, and application logs. Allowlist operational contact fields and verify responses for both assigned and unassigned drivers.
- [ ] Use the existing environments and deployment scripts. Verify local driver serve on port `4202`, the staging driver origin in the Hyper Core CORS allowlist, and SPA fallback for direct trip links. Build with `npx nx build driver --configuration=staging` and `npx nx build driver --configuration=production`. Smoke-test the staging build with a provisioned driver.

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
