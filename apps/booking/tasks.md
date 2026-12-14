# Booking App: Google Maps and Driver Navigation Data

Prepare accurate pickup/drop-off locations during booking so the assigned driver can navigate to the booked stops. Implement customer location selection in `apps/booking`, shared validation and persistence in Hyper Core, and coordinate the handoff with [driver Maps tasks](../driver/tasks.md). The older [booking migration checklist](booking-tasks.md) remains a separate document.

## Current implementation

- `address-search.ts` already provides Google Places suggestions, country filtering, keyboard interaction, and manual-entry fallback.
- `address-places.ts` resolves street address components, validates the selected city, and returns street address and postal code. The selection currently does not carry Place ID or coordinates through checkout.
- `StopChoice` in `booking-api.ts` currently carries a standard point ID or a custom street address, city, province, and postal code.
- Hyper Core's `AddressInput` and `shuttle_user_addresses` already support optional Place ID, latitude, and longitude. Booking-linked address snapshots are already used.
- Standard pickup points currently have names and location ownership but need precise navigation metadata, maintained through Admin.
- Pickup/drop-off is booking-level: all passengers in one booking share those locations. Different stops per passenger require a separate product and schema change.

All tasks below are pending unless explicitly checked. Existing functionality above does not imply that precise map locations reach the driver yet.

## 1. Shared location contract

- [ ] Define a shared selected-address type with street address, city, province, postal code, country, optional Place ID, and optional latitude/longitude. Reuse it across the Places selection result, booking form, API payload, and relevant booking-edit flows.
- [ ] Represent location source and verification separately: Google-selected address, manually entered address, or independently confirmed meeting pin. A Places match is not proof that the pickup is serviceable or that its pin is a safe shuttle meeting point.
- [ ] Keep standard stop selection as `{ pointId }` and custom selection as `{ address }`. Require exactly one source per side; the server resolves canonical standard-stop data rather than trusting client-supplied stop metadata.
- [ ] Preserve existing field names and compatibility with records that lack map metadata. Add source/verification and cache metadata only through coordinated schema and DTO changes where needed.
- [ ] Agree with operations on optional entrance/unit/meeting instructions and their length limits. Keep private customer account information and Admin notes outside the navigation contract.

## 2. Google Places address selection

- [ ] Extend `readStreetAddress` to return the selected Place ID and permitted location coordinates alongside parsed street/postal information. Update its typed Google response interfaces and request only the required fields.
- [ ] Reuse the existing Places loader and autocomplete component. Avoid a second script loader or a separate search implementation for each address field.
- [ ] Keep country restriction to Canada and bias searches to the selected service city. Validate returned country, province, and city rather than treating suggestion text or country filtering as sufficient validation.
- [ ] Preserve current supported custom-address cities and city-side booking rules. A matching Google result must not expand the shuttle service area.
- [ ] Reuse autocomplete session tokens appropriately across suggestions and the selected place lookup. Debounce searches and ignore obsolete responses after typing, changing city, switching trip, or leaving the page.
- [ ] Correctly associate simultaneous pickup/drop-off searches with their own controls. Do not let a late response populate another side or overwrite a newer selection.
- [ ] Clear Place ID, coordinates, and verification when the user edits address identity fields after selecting a suggestion. Do not submit a new street address with an old map pin.
- [ ] Keep separate unit/entrance instructions when they do not change the underlying selected address. Define which edits require location revalidation.
- [ ] Keep manual entry available for unavailable APIs, no results, missing keys, or addresses Google cannot resolve. Mark manual entries as unverified instead of inventing coordinates or claiming a verified match.
- [ ] Prevent checkout from advancing while an explicit place selection is still resolving; show a retry/manual-entry path on failure.

## 3. Customer pickup/drop-off experience

- [ ] Show the selected standard stop's name and approved meeting instructions. Add a View location link or optional preview when a precise location is available.
- [ ] Show a compact confirmation of the selected custom address, including the city and postal code. Make editing or choosing a different suggestion clear on mobile.
- [ ] Offer an optional map preview or operator-approved meeting-pin selection only if included in the agreed scope. Basic booking must not require an embedded map or device location access.
- [ ] If meeting-pin selection is added, explain what the pin represents, validate the service area on the server, and store its provenance independently from Google-sourced location content.
- [ ] Make it clear that pickup/drop-off applies to the entire booking party. Do not ask every additional passenger to repeat the same address.
- [ ] Display the final pickup/drop-off and instructions in the review/checkout summary and booking confirmation. Avoid exposing internal Place IDs or verification implementation details to customers.
- [ ] For airport journeys, use the designated pickup/drop-off meeting points maintained in Admin, not a generic airport centroid or city label.
- [ ] Preserve the current custom-address fee and quote refresh behavior. Changing a map pin or address must not bypass existing pricing rules or leave a stale quote.
- [ ] Retain keyboard selection, accessible labels, loading/error announcements, large touch targets, and suggestion lists that fit narrow screens. Do not add timezone labels to these flows.

## 4. Booking payload and persistence

- [ ] Extend the booking form's selected-address state and `StopChoice.address` to retain map metadata from selection through quote and booking creation.
- [ ] Carry the same selected address through sign-in interruptions and retry flows without attaching stale metadata to changed form values. Follow existing draft persistence decisions; do not introduce persistent storage of passenger/address data solely for Maps.
- [ ] Validate latitude/longitude ranges, paired coordinate presence, Place ID length, allowed address fields, and supported service area in Hyper Core. Treat browser values as untrusted; define any server-side resolution needed before calling a location verified.
- [ ] Ensure signed-in, guest, and kiosk creation paths preserve the same address contract and apply equivalent validation. Standard-stop bookings must continue to work without custom metadata.
- [ ] Persist custom locations as booking-linked address snapshots through the existing snapshot flow. Verify actual Place ID/coordinate values reach `shuttle_user_addresses`; avoid redundant coordinate columns on bookings when the snapshot supplies them.
- [ ] Preserve a booking's selected location if the customer later edits their profile address. Define retention and refresh behavior for provider-derived metadata separately from the customer-supplied booking address.
- [ ] Keep booking writes, CSRF handling, payment rules, server-calculated fares, and idempotency intact. A Maps lookup or location confirmation must not create a booking or start a payment by itself.

## 5. Booking details, edits, and reschedules

- [ ] Extend authorized booking-detail responses as needed to display resolved pickup/drop-off and approved instructions. Return only fields required by the relevant customer, Admin, or driver screen.
- [ ] Reuse the same location selection and invalidation behavior for booking edits, reschedules, and kiosk flows wherever custom addresses are supported. Inventory these entry points before implementation.
- [ ] On a route or direction change, clear incompatible stop selections and map metadata. Require the customer to choose valid stops for the new trip and obtain a fresh quote.
- [ ] Use existing booking revisions for location changes. Refresh after a conflict instead of overwriting a newer dispatch/customer update.
- [ ] Coordinate changes with the driver stop plan: refreshed manifests must show the new booking locations, remove a rescheduled party from its previous trip, and handle corrections affecting already-started work explicitly.
- [ ] Define customer-edit cutoffs once boarding or trip progress begins. Enforce them on the server and use the dispatch correction workflow when a customer can no longer change the stop.

## 6. Handoff to Admin and Driver

- [ ] Coordinate standard-stop schema, Places selection, precise airport meeting points, and operator verification with Admin. Booking consumes the canonical standard-stop catalog; customers must not modify shared pickup points.
- [ ] Agree on the resolved location response used by the driver manifest: source reference, display name, full address, Place ID, permitted coordinates, meeting instructions, and verification state.
- [ ] Keep booking passenger rows and party size unchanged. Sharing a stop with another booking must not merge bookings or create extra passengers.
- [ ] Verify customer-provided meeting instructions reach the assigned driver through an allowlisted operational projection, without exposing private Admin notes or unnecessary account details.
- [ ] Keep route ordering, Google Maps navigation launch, route optimization, and pickup/drop-off progress in the driver/Hyper Core workstream. Booking supplies locations; it does not decide the live driver's stop sequence.
- [ ] Define the fallback for confirmed bookings with missing or unverified map data. Preserve full address text and provide an operational resolution path instead of silently choosing an approximate destination.

## 7. Google configuration and data handling

- [ ] Verify Google Places configuration for development, staging, and production. Restrict browser keys to authorized website origins and required APIs; keep server credentials outside Angular bundles.
- [ ] Recheck current Google Maps Platform field, session-token, attribution, storage, and caching requirements before implementation. Do not assume all Google-derived address, coordinate, or route data can be retained indefinitely.
- [ ] Retain Place IDs as permitted and track fetched/expiry metadata for cached provider content. Distinguish this content from independently supplied customer/operator location information and implement required refresh/deletion behavior.
- [ ] Replace or verify the current text-only autocomplete attribution against Google's required assets and presentation rules. Preserve attribution if a map preview is added.
- [ ] Review privacy disclosures for sending address search text to Google. Keep passenger names, phone numbers, booking references, and private notes out of autocomplete requests and Maps URLs.
- [ ] Configure request limits and billing alerts. Load Maps functionality only where needed, request narrow field sets, and preserve manual entry when the provider fails.

## 8. Verification and acceptance

- [ ] Test that selecting a suggestion preserves Place ID and coordinates through the form, API, snapshot, booking detail, and assigned driver manifest.
- [ ] Test that editing the street/city, changing trip direction, or switching from custom address to a standard point clears obsolete map metadata.
- [ ] Test city-to-airport and airport-to-city bookings with standard stops, manual addresses, and Google-selected addresses. Verify the exact airport meeting point and city-side custom-address restrictions.
- [ ] Test wrong-city/province/country results, malformed metadata, only one coordinate supplied, incomplete Google address components, and legacy records without map data.
- [ ] Test unavailable Places service, missing configuration, no suggestions, slow/out-of-order responses, repeated selection, keyboard interaction, and two address controls on the same screen.
- [ ] Test signed-in, guest, and kiosk flows, sign-in during booking, retries, customer edits, reschedules, and stale revisions. Verify fees and payment behavior remain correct.
- [ ] Test mobile layout and accessibility on Android and iOS, including selecting a suggestion without accidental form submission and opening location previews.
- [ ] Run relevant frontend/backend checks and validate any schema changes. Smoke-test staging with real permitted test locations and an assigned driver before rollout.

A completed first release lets a customer select or enter the intended address, review it before payment, and create a booking whose assigned driver can navigate to that same location. Unverified/manual locations remain visibly distinguishable and retain a usable text address.

## Source files and references

- [Address autocomplete](src/app/address-search.ts) and [Places loader/parser](src/app/address-places.ts)
- [Booking form](src/app/booking-page.ts), [template](src/app/booking-page.html), and [API contracts](src/app/booking-api.ts)
- [Backend booking DTOs](../hyper-core/src/app/modules/bookings/booking.dto.ts), [pricing and address snapshots](../hyper-core/src/app/modules/bookings/booking-pricing.ts), and [schema](../hyper-core/database/schema.sql)
- [Driver integration tasks](../driver/tasks.md)
- [Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) and [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)
