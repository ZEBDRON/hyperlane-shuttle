# Migrate the shuttle booking form to Angular

You are an expert Angular developer. Migrate the complete booking form from `/Users/sebinalbert/repos/hyperlane-ca/shuttle/index.php` into `apps/booking` in `hyperlane-shuttle`. Follow the related PHP, JavaScript and CSS only as needed to reproduce the booking flow.

- [ ] Port scheduled shuttle booking, including trip selection, pickup and drop-off, custom addresses, passenger details, fare and promo updates, checkout, and confirmation.
- [x] Preserve the current design, branding, and styles. Build mobile-first because about 90% of customers book on phones. Use touch-friendly controls, readable fields, and layouts that fit narrow screens.
- [x] Connect the form to the existing `apps/hyper-core` APIs through Angular services. Verify the request and response contracts, and surface missing API capabilities as blockers.
- [ ] Preserve all existing validation with Angular Reactive Forms. Show field errors clearly and display validation errors returned by the API.
- [ ] Prefer accessible Angular components for date selection, location search, and passenger controls. Replace legacy packages only where a compatible Angular option clearly improves the mobile experience while preserving the design.
- [ ] Build the booking app and verify the complete flow on a narrow mobile viewport and desktop, including invalid input, unavailable trips, promo errors, and checkout outcomes.

## Migration status

- The Angular form is available at `/` and `/shuttle/book`. The existing customer dashboard is at `/account`, and the kiosk is at `/kiosk`.
- Catalog, fare, booking creation, and payment reconciliation use Hyper Core. The booking options endpoint exposes the existing booking, Stripe, and manual-payment flags. Production uses the configured HyperCore API origin, a matching CORS allowlist entry, and `BOOKING_APP_URL` set to the Angular booking page.
- Hyper Core requires an authenticated account for quotes and writes. The Angular checkout offers sign-in and registration in place. Automatic guest account creation remains a backend gap.
- The public trip catalog lacks seat counts. Signed-in users get capacity validation at the passenger step, and all users get it when a quote is requested. Custom addresses use manual entry because the public API has no address-suggestion contract.
- Phone fields retain the legacy minimum of seven digits and accepted punctuation. Booker numbers are validated using Canadian or international numbering rules. International callers enter the calling code in the phone field. Drafts stay in the current page through sign-in and are not restored after refresh.
- Production build, TypeScript checks, and responsive Chromium flows were verified with fixture responses. Live Hyper Core and Stripe verification remains open because this workspace cannot bind a local server socket.
