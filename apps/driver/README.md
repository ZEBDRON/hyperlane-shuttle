# Hyperlane Driver

Run `npm run hyper-core:dev` and `npx nx serve driver` from the repository root, then open [localhost:4202](http://localhost:4202). Hyper Core must allow `http://localhost:4202` in `CORS_ORIGINS` and have Twilio SMS configured. The driver app uses the existing account session and CSRF flow.

Drivers sign in with a six-digit SMS code. My trips shows published assignments from the current Pacific service date onward, including trips with zero bookings. Signed-in drivers can open an assigned trip directly, view their profile, or sign out. Driver trip reads are assignment-scoped and passengers are represented only as a confirmed count in the trip summary.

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
| GET | `/driver/trips` | List published assigned trips from today onward |
| GET | `/driver/trips/:tripId` | Read an assigned published trip |
| POST | `/auth/logout` | End the account session |
