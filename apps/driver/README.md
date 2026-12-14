# Hyperlane Driver

Run `npm run hyper-core:dev` and `npx nx serve driver` from the repository root, then open [localhost:4202](http://localhost:4202). Hyper Core must allow `http://localhost:4202` in `CORS_ORIGINS` and have Twilio SMS configured. The driver app uses the existing account session and CSRF flow.

Drivers sign in with a six-digit SMS code. Successful sign-in creates a persistent session lasting 15 days from sign-in, including across browser restarts. Activity does not extend this deadline; signing out, deactivation, or revoked access ends the session earlier. Existing sessions receive the longer lifetime on the next sign-in. My trips opens on the current Pacific service date and includes published assignments with zero bookings. Drivers can pick an upcoming date or look back up to 30 calendar days. The calendar and departure times use `America/Vancouver` regardless of device timezone. Draft trips stay in Admin.

Signed-in drivers can open an assigned trip directly, view the vehicle and capacity, and see confirmed booking references and party sizes in the read-only manifest. The boarding window and attendance controls are tracked in [tasks.md](tasks.md).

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

After applying the catalog map migration, `GET /api/v1/driver/trips/:tripId/navigation` returns the assigned trip and confirmed bookings' pickup/drop-off names, Google Place IDs, or coordinate pins. Custom address snapshots take precedence over standard points. Missing pins stay explicit; the API never substitutes a city centre. Navigation buttons and route planning remain tracked in [tasks.md](tasks.md).
