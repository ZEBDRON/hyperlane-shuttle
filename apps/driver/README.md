# Hyperlane Driver

Run `npm run hyper-core:dev` and `npx nx serve driver` from the repository root, then open [localhost:4202](http://localhost:4202). Hyper Core must allow `http://localhost:4202` in `CORS_ORIGINS` and have Twilio SMS configured. The driver app uses the existing account session and CSRF flow.

Drivers sign in with a six-digit SMS code. Successful sign-in creates a persistent session lasting 15 days from sign-in, including across browser restarts. Activity does not extend this deadline; signing out, deactivation, or revoked access ends the session earlier. Existing sessions receive the longer lifetime on the next sign-in. My trips opens on the current Pacific service date and includes published assignments with zero bookings. Drivers can pick an upcoming date or look back up to 30 calendar days. The calendar and departure times use `America/Vancouver` regardless of device timezone. Draft trips stay in Admin.

Signed-in drivers can open an assigned trip directly, view the vehicle and capacity, and see the confirmed passengers grouped by their booked pickup and drop-off stops. Drivers can record passenger progress on open and departed trips. See [tasks.md](tasks.md) for the remaining driver work.

## Provision a driver

1. Have operations confirm the driver’s name, work email, and control of the SMS-capable number. Use the international format, such as `+12505550123`.
2. A database operator creates a `shuttle_account_identities` row with `account_kind = 'driver'` and a matching `shuttle_drivers` row in the same transaction. Keep the same ID and email in both rows. Use a unique email and avoid duplicate phone numbers among drivers. The driver row requires a bcrypt hash. For SMS-only access, generate the hash from a random password and discard the password.
3. Set `phone_verified = 1` only after operations has confirmed control of the number. Set `is_active = 1` to enable sign-in. If the number changes, clear verification until operations confirms the new number and invalidate any existing driver sessions through the activation workflow.
4. In Admin, edit the trip and select the driver and vehicle. Publish the trip so it appears on the driver’s schedule.

To revoke access, a superadmin calls `PUT /api/v1/admin/accounts/:id/active` with `{ "active": false }` through an authenticated Admin session. This invalidates prior sessions and outstanding codes. Reassign trips in Admin when another driver will operate them.

## Sign-in and trips API

| Method | Route under `/api/v1` | Purpose |
| --- | --- | --- |
| POST | `/auth/driver/otp/request` | Send a code to the verified driver number in `{ identifier }` |
| POST | `/auth/driver/otp/verify` | Exchange `{ challengeId, code }` for a driver session |
| POST | `/auth/otp/cancel` | Cancel a pending code in the current browser session |
| GET | `/auth/me` | Restore the session and load the driver profile |
| GET | `/driver/trips?date=YYYY-MM-DD` | List published assigned trips for one service date. Defaults to Pacific Today. |
| GET | `/driver/trips/:tripId` | Read an assigned published trip |
| GET | `/driver/trips/:tripId/manifest` | Read the assigned trip and its confirmed booking references and party sizes |
| POST | `/auth/logout` | End the account session |

### Navigation location data

For existing databases, apply `20261214-catalog-map-locations.sql` and `20261214-driver-stop-progress.sql` before deploying Hyper Core. In Admin, use the pickup-point editor to enter the street address and meeting instructions for a named stop.

Apply [20261224-passenger-transport-status.sql](../hyper-core/database/migrations/20261224-passenger-transport-status.sql) after the stop-progress migration and before starting the updated backend. The migration updates existing check-ins and saves the three driver outcomes as `boarded`, `dropped_off`, and `no_show`.

The trip screen groups confirmed bookings by their booked stops. Pickups come before drop-offs, with shared stops grouped in booking order within each leg.

The **Map** links use [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) and require no API key. They request driving navigation to the saved Place ID or meeting pin. Google Maps uses the device’s location when available and may show a route preview. The link opens the Maps app where supported and falls back to the browser. Address-only stops open a Maps search. Stops without an address or map reference offer a dispatch link.

`GET /api/v1/driver/trips/:tripId/navigation` returns the assigned trip’s confirmed parties, passenger phone numbers, and transport progress. `PATCH /api/v1/passengers/:id/transport` records boarding, no-show, or drop-off with the booking revision and trip ID. Use the **Status** dropdown on a pickup passenger card, or swipe right on the card to record boarding. At an airport pickup, select **Passengers** to open the cards. The phone icon uses masked calling for eligible pickups when configured and opens the device dialer otherwise. **No-show** becomes available after the driver requests a masked call and Twilio accepts the request.

To enable masked calls, set `TWILIO_DRIVER_VOICE_NUMBER` to a Voice-capable E.164 number on the configured Twilio account. Hyper Core uses `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`. `POST /api/v1/passengers/:id/call` rings the driver’s verified number first. When the driver answers, Twilio dials the passenger using the business number as caller ID. Drivers confirm the outcome before recording a no-show.
