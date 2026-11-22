# Hyperlane Shuttle Booking

The `booking` Nx app is the mobile-first Angular frontend for Hyperlane’s scheduled airport shuttles. Customers choose a trip and stops, enter traveller details, review their fare and any promo discount, and complete checkout. Hyper Core supplies the catalog, validates availability and pricing, and manages bookings and payments. Trip dates and times use Pacific time.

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

### Test checkout

You can browse the catalog as a guest. Sign in or create an account to get a quote and submit a booking. Set these flags in `apps/hyper-core/.env.development` and restart the API after changing them.

| Setting | Purpose |
| --- | --- |
| `BOOKING_WRITES_ENABLED=true` | Allow the app to create bookings in the development database |
| `PUBLIC_MANUAL_PAYMENT_ENABLED=true` | Offer manual payment for testing without Stripe |
| `STRIPE_CHECKOUT_ENABLED=true` | Enable card checkout with Stripe test credentials and `BOOKING_APP_URL=http://localhost:4200` for the return page |

## Production build

```sh
npx nx build booking
```

The build writes static assets to `dist/apps/booking/browser`. Serve that directory with a fallback to `index.html` for Angular routes. Set the HyperCore API URL in the matching [Angular environment file](../../README.md#angular-environments) before building. Add the booking site origin to `CORS_ORIGINS` and set `BOOKING_APP_URL` to the deployed booking page for Stripe returns.

## Regional page content

Booking page titles, headings and service descriptions identify Terrace, Kitimat and Prince Rupert in Northwest British Columbia. The airport is named Northwest Regional Airport Terrace-Kitimat (YXT). The root HTML supplies the default title and description, and `BookingPageMetadata` updates both on Angular navigation, including the `/shuttle/book` alias, Help and account routes. Geographic wording describes the existing airport-to-city service and does not imply direct city-to-city routes. Static HTML uses the booking description; other route metadata is applied in the browser.
