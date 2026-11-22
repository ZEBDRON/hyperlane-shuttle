# Phase 7 payments, receipts and kiosk

> Historical migration runbook: the enable/disable switches described here have been retired. Use the current [Hyper Core runtime configuration](../../apps/hyper-core/README.md#normal-runtime-configuration).


HyperCore stores every payment attempt in `shuttle_payments`. The Phase 7 mapping table records Stripe Checkout Session and PaymentIntent IDs against the exact card attempt. Booking payment fields remain a summary. The mapping table starts empty for legacy payments because their session IDs cannot safely be assigned to an ambiguous attempt. Legacy bookings stay on the verified PHP return path or go to dispatch for reconciliation.

## Checkout and receipts

The existing booking quote calculates the price. For card payment, create the booking with `paymentMethod: "card"`, the current `quotedTotalCents`, and an `Idempotency-Key`. Creation reserves seats and writes the pending payment and card attempt in one transaction. Start Stripe Checkout separately so a provider timeout can be retried without recreating the booking. All application mutations use the session's CSRF token.

| API under `/api/v1` | Purpose |
| --- | --- |
| `POST /bookings/:id/checkout` | Start or resume the authorized public or charter Checkout Session. |
| `POST /bookings/:id/checkout/reconcile` | Check the recorded provider session. Dispatch can also reconcile known kiosk sessions here. |
| `POST /payments/stripe/webhook` | Receive Stripe events. The exact raw body and Stripe signature authenticate this endpoint. |
| `GET /bookings/:id/receipt`, `GET /bookings/:id/receipt.pdf` | Authorized receipt for a paid booking. Kiosk guests sign in on a personal device with the booking contact to retrieve it. |
| `POST /bookings/:id/payments/:paymentId/record-manual` | Dispatch records the exact matching manual or invoice attempt. |

Success and cancel URLs are display hints. Checkout reconciliation retrieves Stripe's current session, validates amount, currency, booking reference, attempt metadata and provider IDs, then updates one attempt and the booking summary. A verified expired Checkout Session can release a hold. A late payment on a cancelled booking remains recorded and creates a dispatch audit item without reopening the booking. An unresolved provider request remains held until it can be reconciled. The receipt uses booked subtotal, discount and total and derives historical GST from those stored amounts. PDFKit's bundled fonts ship with its runtime dependency.

The booking app can resume or reconcile a pending booking and open a paid receipt. Free, manual and invoice paths retain their existing meanings. Recording a manual payment never calls Stripe or initiates a refund.

## Kiosk

The booking app serves the dedicated kiosk UI at `/kiosk`. Its API uses the separate HttpOnly kiosk cookie and a short session. Use a managed kiosk gateway to inject `X-Kiosk-Key` on `GET /api/v1/kiosk/bootstrap` for authorized devices. Keep the key server-side and strip any inbound client-supplied version of that header at the gateway. Never embed it in Angular.

The kiosk catalog and schedule restrict trips to YXT outbound routes to Kitimat and Prince Rupert. Quote and checkout use the shared seat inventory rules and standard or city-side custom stops. A kiosk session has at most one checkout and can resume it after refresh while the session is active. Reset rotates the device session and clears the screen. It does not release a possibly paid reservation. Guest checkout creates a customer account when needed and leaves existing profiles and account login sessions intact.

## Staging rollout

Run from the repository root after a verified backup and the Phase 5–6 migrations:

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
npm run hyper-core:build
# Supply staging migration credentials before running this command.
HYPER_CORE_PAYMENTS_MIGRATION=true node apps/hyper-core/scripts/run.cjs migrate staging
```

Use `STRIPE_CHECKOUT_ENABLED=true` with a test-mode key, the new endpoint's separate `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY=cad` and the actual `BOOKING_APP_URL`. Enable `KIOSK_ENABLED` only with the managed gateway, `KIOSK_ACCESS_KEY` and `KIOSK_APP_URL` configured. Leave booking writes disabled until Phase 5–6 writer cutover conditions are met. Keep Checkout return settings stable while recovering in-flight provider requests. Subscribe the endpoint to Checkout Session completed, expired and async payment outcome events. Keep the legacy and HyperCore endpoints separate during coexistence.

Apply the [legacy Stripe verification patch](php-stripe-return-verification.patch) from the sibling PHP checkout. It verifies the Stripe Session before recording payment and updates only a uniquely matched attempt. Ambiguous legacy attempts require dispatch review. Test valid and invalid return URLs, duplicate and reordered events, cancelled bookings, kiosk reset and receipt rendering with Stripe test mode and the deployed reverse proxy.

Local verification used a disposable MariaDB database and simulated Stripe responses. It covered webhook signatures, mismatched amounts, duplicate and reordered events, exact attempt updates, late payments, kiosk session isolation and reset, manual charter settlement, and HTML/PDF receipts. Live Stripe delivery, managed kiosk gateway provisioning, staging migration and PHP rollout remain open.
