# Hyperlane Shuttle Booking

The `booking` Nx app is the mobile-first Angular frontend for Hyperlane’s scheduled airport shuttles. Customers choose a trip, stops and total passenger count, enter their contact details plus each additional passenger’s name, required phone number (with country code), and optional email address, then review the fare and complete checkout. Hyper Core supplies the catalog, validates availability and pricing, and manages bookings and payments. Trip dates and times use Pacific time.

| Route | Purpose |
| --- | --- |
| `/` or `/shuttle/book` | Start a booking |
| `/account` | Sign in and view bookings and receipts |
| `/kiosk` | Open the shuttle kiosk, which requires separate enrollment |

## Run locally

Run the following commands from the repository root.

1. Install the workspace dependencies.

   ```sh
   npm ci
   ```

2. Follow the [Hyper Core local setup](../hyper-core/README.md#local-setup) to configure a development database and apply the migrations. The database needs catalog data in `shuttle_locations` for airports and cities, plus stops and scheduled trips you want to test. Start the API in one terminal.

   ```sh
   npm run hyper-core:dev
   ```

3. Start the booking app in a second terminal.

   ```sh
   npx nx serve booking
   ```

4. Open [http://localhost:4200](http://localhost:4200). The browser calls HyperCore directly at `http://localhost:3000/api/v1`. Keep `http://localhost:4200` in HyperCore’s `CORS_ORIGINS` for credentialed requests.

### Google Places address search

Set `googleMapsApiKey` in the Booking app's matching file under `apps/booking/src/environments` before building. Use a browser key with billing, Maps JavaScript API, and Places API (New) enabled. Allow the booking site's origin in the key's website restrictions, or `http://localhost:4200/*` for local development. Manual address entry is available when no key is configured or Google Places is unavailable.

### Test checkout

Guests can browse, get a quote, apply a promo and pay without signing in. A customer account is created when needed using the booking email and phone. Bookings are available by default. Configure payment settings in `apps/hyper-core/.env.development` and restart the API after changes.

| Setting | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY=sk_test_...` | Enable card checkout automatically; set `BOOKING_APP_URL=http://localhost:4200/shuttle/book` for the return page |
| `STRIPE_WEBHOOK_SECRET=whsec_...` | Verify incoming Stripe webhook events; without it, payment verification uses return-page/API reconciliation and the worker |

## Production build

```sh
npx nx build booking
```

The Hyperlane portal is served at `/` and the shuttle booking flow at `/shuttle/book`. The portal contact form, service pages, About, Careers, and Corporate Portal use the existing Hyperlane website.

The build writes static assets to `dist/apps/booking/browser`. Serve that directory with a fallback to `index.html` for Angular routes. Set the HyperCore API URL in the matching [Angular environment file](../../README.md#angular-environments) before building. Add the booking site origin to `CORS_ORIGINS` and set `BOOKING_APP_URL` to the deployed `/shuttle/book` page for Stripe returns. For a subdirectory deployment, include its prefix in that URL.

Age is not collected, stored or displayed. Customers travelling with children or infants select the corresponding checkbox to review the infant car-seat and child-seat/booster notice before checkout. They must acknowledge responsibility before continuing. The same notice is used by kiosk bookings. The declaration is used only to show the notice; the existing safety acknowledgement is saved with the booking.

Checkout follows the legacy PHP booking page: editable trip/contact/passenger review, refund policy, promo/medical-support code, online card payment, and a server-quoted fare breakdown with GST and discounts. Guests can complete checkout without signing in. Paid customer bookings use Stripe card checkout only. Zero-value bookings submit requests for dispatch confirmation without charging a card. Editing details preserves the form; an unapplied promo, missing quote or unavailable payment option blocks submission. Retries reuse the existing booking request key.

Guest checkout uses `/api/v1/guest/bookings/quote`, `/guest/bookings` and the booking-specific `/guest/bookings/:id/checkout` endpoints. Calls retain credentials and CSRF protection. Stripe returns are reconciled using the same browser session; if that session expires, sign in separately to manage the booking. No account is automatically authenticated or marked verified during checkout.

Additional passenger phone numbers are required and stored per booking in `shuttle_booking_passengers.phone`, normalized to international format. Email is optional and saved in `shuttle_booking_passengers.email`. Booking status updates and trip reminders reach the booker and passenger contacts through configured SMS/email channels. Shared contacts are deduplicated. No age is captured.

In staging and production, Hyper Core rejects disposable, placeholder and non-mail-receiving email domains during registration and booking. The booking, registration and kiosk flows show specific email errors; temporary DNS verification failures ask the user to retry. Development still supports test addresses. These checks do not mark a mailbox verified or prove inbox ownership.
