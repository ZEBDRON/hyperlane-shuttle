# Admin App: Google Maps and Shuttle Stop Management

Manage accurate standard pickup/drop-off locations and dispatch corrections in `apps/admin`. Hyper Core owns location validation, booking snapshots, stop-plan revisions, and audit history. Coordinate this work with [Booking Maps tasks](../booking/tasks.md) and [Driver Maps tasks](../driver/tasks.md).

## Current implementation

- The Locations directory manages cities, airports, and pickup points. Pickup points can belong to either location type; City is the first location-type option.
- `location-name-input.ts` and `google-places.ts` already search for city/airport names. The existing selection retrieves a name, not a precise shuttle meeting location.
- The pickup-point editor currently captures a name, parent location, active state, and default selection. It does not capture a street address, Place ID, coordinates, or meeting instructions.
- Booking-linked custom addresses already have optional Place ID and latitude/longitude fields in `shuttle_user_addresses`. The Booking app needs to carry this metadata through its form and payload.
- Trips already support driver/vehicle assignment. The driver manifest and operational stop plan need the richer location data described in the linked Driver tasks.

The items below are planned work, not implemented features.

## 1. Delivery phases and ownership

| Phase | Admin deliverable | Shared dependency |
| --- | --- | --- |
| 1 | Search, verify, and maintain precise standard stop locations | Standard-stop schema and location DTOs |
| 2 | Review booking locations and make audited dispatch corrections | Booking snapshots, driver manifest, and revision-aware correction APIs |
| 3 | Preview and manage trip stop order and route suggestions | Driver stop plan and optional Routes API integration |

- [ ] Keep a city/airport network location separate from an exact passenger meeting point. Selecting an airport or city name must not automatically verify a shuttle pickup pin.
- [ ] Use one canonical standard-stop catalog across Admin, Booking, and Driver. Avoid separate per-app copies or a second driver-only pickup-point directory.
- [ ] Preserve existing role controls. Server-authorized writers manage locations; read-only accounts can inspect approved details. Define dispatch permissions for booking corrections and stop-plan changes before exposing those controls.
- [ ] Preserve status, fare, payment, assignment, pagination, and booking-review behavior while adding Maps functionality.

## 2. Standard-stop schema and contracts

- [ ] Extend `shuttle_pickup_points` with the navigation fields needed for a precise stop: address, optional Google Place ID, and an exact meeting/entrance pin when the establishment's main pin is insufficient.
- [ ] Define structured address fields and approved meeting instructions. Retain the stop's operational display name and existing `location_id`, active, and default-selection behavior.
- [ ] Distinguish a provider's place location from an independently confirmed boarding pin. Record source, verification state, verified-by actor, verification timestamp, and relevant location version.
- [ ] Track fetched/expiry metadata separately for cached Google-derived content. Do not treat permission to retain a Place ID as permission to retain all returned content indefinitely.
- [ ] Validate coordinate ranges and paired coordinate presence, Place ID length, address/instruction lengths, and parent-location consistency in Hyper Core.
- [ ] Define duplicate detection using stable place identity and meeting-point details. Two distinct entrances may legitimately share a Google Place ID; names alone must not decide whether stops are duplicates.
- [ ] Add migration SQL and update `schema.sql`, catalog DTOs/repository/service, Admin API models, and shared resolved-location contracts. Preserve existing stop IDs and booking foreign keys.
- [ ] Keep old stops readable and editable when new metadata is missing. Mark verification status explicitly rather than silently inventing coordinates.

## 3. Add/Edit pickup-point form

- [ ] Extend the current pickup-point form with Places search for a business or full street address. Reuse/refactor the existing loader where practical; keep city/airport name search distinct from precise stop search.
- [ ] Bias searches to the chosen parent location and Canada. Validate the returned country, province, locality, and actual service-area eligibility on the server where required; search bias alone is not service-area validation.
- [ ] Return the selected Place ID and required address/location fields using narrow field requests. Keep autocomplete session handling consistent with the selected details request.
- [ ] Show the selected address and an optional map preview before saving. Let an operator distinguish the building location from the exact entrance/meeting point.
- [ ] Support an independently confirmed meeting pin and entrance instructions where the default place location is unsuitable. Provide an accessible alternative to dragging a marker, and define how operator confirmation is recorded.
- [ ] Clear obsolete Place ID/coordinate metadata when the underlying address or parent location changes. Ignore outdated search/detail responses after the operator changes the selection or closes the editor.
- [ ] Keep the operational stop name editable without confusing a label change with a changed navigation location. Preserve the current City-first dropdown ordering.
- [ ] Keep manual address entry available when Google is unavailable. Save such stops as unverified unless an operator independently confirms the meeting location through the supported workflow.
- [ ] Display loading, no-results, configuration, permission, and provider errors clearly. Prevent duplicate saves and do not report success before the API confirms it.
- [ ] Recheck Google attribution requirements for the search results and any preview map. Keep search, selection, and verification usable on narrow screens and with keyboard/screen reader navigation.

## 4. Directory verification and existing-stop rollout

- [ ] Add a concise location summary and verified/unverified indicator to pickup-point details or rows. Keep full editing in the form so the directory remains readable.
- [ ] Add a filter for stops missing a precise location or awaiting verification, with a clear next action to review the stop.
- [ ] Provide View in Google Maps for a resolved place, verified meeting pin, or explicit full-address lookup. Make unverified address lookups distinguishable; do not imply that opening Maps verifies a stop.
- [ ] Review existing Kitimat, Prince Rupert, and airport stops individually. Confirm the exact boarding side, entrance, terminal door, or shuttle parking area with operations.
- [ ] Verify airport pickup and airport drop-off meeting points independently where they differ. Do not use the airport centroid as the default navigation destination.
- [ ] Retain referenced stops when deactivating them. Remove inactive stops from new booking choices while preserving existing booking/history display.
- [ ] Define whether a default stop can be unverified and how operators are alerted. Do not silently activate, relocate, or replace stops during metadata backfill.

## 5. Booking location review and dispatch corrections

- [ ] Show resolved pickup/drop-off locations, source type, approved instructions, and verification state in booking detail. Prefer the booking-linked custom address snapshot over current customer profile data.
- [ ] Provide map links or previews for both sides. Keep passenger contact details, booking references, and private notes out of Google requests and Maps URLs.
- [ ] Add an explicit Change pickup/drop-off workflow for authorized dispatch roles. Opening a map or selecting a stop for viewing must not change the booking.
- [ ] Restrict choices to valid standard stops or supported custom addresses for the booked trip. Preserve the rule of one source per side and the current city-side custom-address restrictions.
- [ ] Separate an operational meeting-pin clarification from changing a purchased booking stop. Define which action updates the booking, affects charges, and requires customer communication.
- [ ] Use booking revisions and assignment/plan revisions where applicable. Lock and revalidate affected records on writes; return conflicts rather than overwriting a newer customer or dispatch change.
- [ ] Record actor, timestamp, previous/new location, and correction action in the audit trail. Define an optional correction note separately; do not reintroduce a mandatory reason for ordinary booking-status review.
- [ ] Recalculate any affected custom-address fees through existing server pricing. Define payment adjustment/refund handling before allowing changes that alter the total; never silently rewrite a paid amount.
- [ ] Make customer notification behavior explicit and reuse the outbox. Do not notify passengers merely because an operator previews a location or edits unrelated catalog metadata.
- [ ] Refresh the assigned driver's manifest and reconcile outstanding stop-plan membership after a correction. Preserve completed pickup/drop-off events and require explicit handling when a journey has already started.

## 6. Shared-stop edits and location history

- [ ] Define how editing a standard stop affects future bookings, confirmed bookings, and active trips. Show the operator the impact before changing a referenced navigation location.
- [ ] Use a location version or operational snapshot for an active stop so a catalog edit cannot silently redirect a driver already navigating there.
- [ ] Distinguish safe label/instruction maintenance from a changed address or meeting pin. Preserve the previous operational location for history and audit where required.
- [ ] Prevent deletion or merging from orphaning bookings or completed stops. Define an explicit reviewed replacement workflow when operations retires or consolidates locations.
- [ ] Keep manual/operator-supplied data and retained provider metadata distinguishable through updates, refreshes, and history handling.

## 7. Trip stop order and route preview — later phase

- [ ] Add a trip stop-plan view with grouped bookings/passengers, pickup/drop-off actions, exact meeting locations, sequence, and current progress.
- [ ] Use the shared plan owned by Hyper Core and consumed by Driver; do not derive a second independent Admin route from table sort order.
- [ ] Support authorized manual ordering with accessible move controls, plan revisions, audit entries, and conflict handling. Preserve completed stops and related pickup-before-drop-off constraints.
- [ ] For city-to-airport trips, preserve the designated airport destination. For airport-to-city trips, preserve the airport pickup and the booked city drop-offs.
- [ ] Optionally request route geometry, distance/duration, and suggested intermediate-stop ordering from Hyper Core's Routes API integration.
- [ ] Enforce service windows, fixed endpoints, completed work, and dispatch constraints before accepting an optimized sequence. If simple waypoint optimization cannot satisfy them, keep manual ordering or use a suitable constrained planning approach.
- [ ] Preview a proposed sequence before accepting it; persist the accepted order and revision. Never silently reorder an active journey after a refresh or background route calculation.
- [ ] Distinguish suggested arrival times from scheduled departure and the driver's estimated departure field. Do not overwrite operational estimates with routing output.
- [ ] Keep saved ordering and stop details usable if Google Maps or routing calls fail. Do not add continuous vehicle tracking as an implicit dependency.

## 8. Configuration and integration

- [ ] Configure Places and optional Maps JavaScript support for Admin in development, staging, and production. Restrict browser keys to intended Admin origins, including `admin-staging.hyperlane.ca`, and required APIs.
- [ ] Keep routing credentials in Hyper Core. Add supported server/API restrictions, quotas, billing alerts, and request throttling; avoid requesting route calculations on every UI render.
- [ ] Review current Google Maps Platform storage, refresh, deletion, attribution, and privacy requirements before implementation. Implement the applicable handling for Google-derived coordinates and other content.
- [ ] Request only fields used by the workflow. Keep passenger data out of mapping requests, logs, and analytics, and clear sensitive operational views after logout or revoked access.
- [ ] Coordinate migrations and shared contracts across all three apps. Deploy backward-compatible reads/schema support before enabling new Admin writes that older consumers cannot understand.
- [ ] Document environment setup, existing-stop verification steps, incomplete-data fallback, and staged rollout in the Admin/backend guides.

## 9. Verification and acceptance

- [ ] Test city and airport stop creation/editing, a verified entrance pin, manual entry, missing map metadata, and default/inactive stop behavior.
- [ ] Test wrong country/province/city, invalid coordinate pairs, obsolete selection metadata, duplicated names, and two valid meeting points sharing one Place ID.
- [ ] Test provider failure, missing configuration, slow/out-of-order searches, closing an editor during a request, duplicate saves, and accessible mobile/desktop interactions.
- [ ] Test that a standard-stop metadata update does not silently redirect active trips or overwrite custom-address booking snapshots.
- [ ] Test dispatch corrections, stale revisions, simultaneous booking edits, fee changes, cancellation, reschedule, driver reassignment, and an active trip with completed passenger actions.
- [ ] Test read-only and unauthorized roles against both UI controls and API writes. Verify an unassigned driver cannot read corrected passenger locations or write progress.
- [ ] Verify the full handoff: Admin confirms a meeting point, Booking selects it by canonical ID, and the assigned Driver receives the same resolved navigation location and instructions.
- [ ] Verify correct pickup/drop-off grouping and endpoints in both route directions, plus manual/accepted optimized ordering when Phase 3 is enabled.
- [ ] Run appropriate Angular/backend checks and migration validation. Smoke-test staging with representative stops and bookings before production rollout.

The first release is complete when operations can maintain precise standard stops without changing their IDs, customers can select those stops, and assigned drivers can navigate to the intended meeting point. Corrections and later route planning must preserve booking history, completed work, and clear ownership of changes.

## Source files and references

- [Catalog editor](src/app/catalog-editor.ts), [location name input](src/app/location-name-input.ts), and [Places integration](src/app/google-places.ts)
- [Admin API client](src/app/admin-api.ts) and [Admin workspace](src/app/app.ts)
- [Backend catalog service](../hyper-core/src/app/modules/catalog/catalog.service.ts), [catalog DTOs](../hyper-core/src/app/modules/catalog/catalog.dto.ts), and [schema](../hyper-core/database/schema.sql)
- [Admin backend guide](../hyper-core/src/app/modules/admin/README.md)
- [Booking Maps tasks](../booking/tasks.md) and [Driver Maps tasks](../driver/tasks.md)
- [Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies), [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started), and [Routes stop ordering](https://developers.google.com/maps/documentation/routes/opt-way)
