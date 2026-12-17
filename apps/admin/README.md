# Hyperlane Admin

Run `npx nx serve admin` from the repository root and open `http://localhost:4201`.

## Admin sign-in

Admin access uses Google only. Staging and production accept `@hyperlane.ca` Google Workspace accounts each must already be registered as an active administrator. Development also accepts other verified Gmail or Google Workspace administrator accounts. Configure OAuth credentials and the callback URL on Hyper Core as described in its README.

## Administrator access

Superadmins use **Accounts → Add administrator** to enter a full name, approved Google email, and role. New administrators are active immediately and sign in with Google; no password or invitation email is created. Staging and production enforce the same email policy as Google sign-in, including the personal-email exception. Existing customer/driver emails cannot be promoted by creating an administrator with the same email.

The directory supports name/email search, role/access filters, and server pagination with 15 rows per page. **Manage access** changes roles and active status. These changes invalidate existing sessions. Self role/access changes are blocked, and at least one active superadmin must remain. Driver activation stays in the Drivers table.

This replaces the account-ID form; IDs remain internal API identifiers. Deploy Admin and Hyper Core together. No database migration is needed.

## Google Maps location search

The location name field supports Google Places Autocomplete (New). Select an airport or city, type at least two characters, and choose a suggestion. The primary place name is used intact (for example, `Prince Rupert`), without the address/province suffix. Search matches the selected location type worldwide, with Canadian region formatting. There is no country restriction. The name remains editable; manual entry works if Maps is unavailable. Existing location names are not looked up automatically.

Set `googleMapsApiKey` in each applicable file:

- `src/environments/environment.ts`
- `src/environments/environment.staging.ts`
- `src/environments/environment.production.ts`

Use a browser API key from a Google Cloud project with billing, **Maps JavaScript API** and **Places API (New)** enabled. Restrict the key to those APIs and the admin application's HTTP referrers (including `http://localhost:4201/*` for development and your exact staging/production admin origins). This is a browser-visible Maps key; Google sign-in OAuth credentials are unrelated. Empty keys keep manual entry available and do not load Google scripts.

Requests are debounced, autocomplete session tokens are renewed after selection, and Place Details requests ask only for `displayName`. Predictions stay inside the editor dialog and provide keyboard navigation and Google Maps attribution. Only the selected/edited name is submitted through the existing catalog API; no place IDs, full addresses, or coordinates are added to the location schema. No database migration is required.

References: [Autocomplete Data API](https://developers.google.com/maps/documentation/javascript/place-autocomplete-data), [API security](https://developers.google.com/maps/api-security-best-practices).

## Checks

```sh
node --test apps/admin/tests/api-wiring.test.cjs
npx ngc -p apps/admin/tsconfig.app.json --noEmit
npx eslint apps/admin/src/app
```

## Troubleshooting Maps search

Development uses `environment.ts`; staging and production use their corresponding environment replacements. After setting or changing the key, restart the dev server and reload the browser so it uses the new bundle. Staging/production need a rebuild and deployment.

- **Not configured:** the running bundle has an empty key. Configure the environment used for that build.
- **Could not load:** check browser connectivity, blockers and CSP; allow the Maps JavaScript SDK and its Google endpoints.
- **Denied:** in Google Cloud, enable Maps JavaScript API and Places API (New), confirm billing, and allow the actual admin page origin in the key's website restrictions. `localhost` and `127.0.0.1` are different referrers.
- **Quota reached:** check the project's quota/billing limits.

The field distinguishes these failures without showing the key. For additional diagnosis, open the browser developer console and copy Google's error code (for example `RefererNotAllowedMapError` or `ApiNotActivatedMapError`). Do not copy the key or credential URLs. Try `Terrace Airport` with Airport selected, or `Bengaluru` with City selected; location searches are no longer limited to Canada.

## Pickup points

Pickup points belong to either a city or an airport. Use **Pickup point** on a location row to open the editor with that location selected, or use **Add pickup point** in the directory header. City appears before Airport in type selectors and cities appear first in combined trip-location dropdowns. New forms default to City, except when opened from the Airports tab or a specific airport. Editing an existing record preserves its location type and owner.

## Trip bookings

Trips and Bookings load one server page at a time, with 15 rows per page by default. Search and filters apply before pagination; changing them returns to page 1. Both tables display server totals and previous/next controls. Booking exports still include all matching pages.

The Status dropdown in each trip row saves immediately and offers only allowed transitions. Trips with bookings cannot return to draft. Completed and cancelled trips display a status badge. Failed saves preserve the previous status. Driver and Vehicle show their assigned names; use **Edit trip** to change assignments or other details.

The Trips table shows the total number of booking records for each trip, including cancelled and rejected bookings. Click the count to open Bookings with the exact trip, service date, and city selected. Search and booking status start clear so the results match the count. Pagination and exports retain the trip filter; **View all bookings** or **Reset** clears it. Counts come from the backend, including bookings beyond the current page. Deploy both the admin app and Hyper Core together; no database migration is required.

## Import trips from Excel

Choose **Import Excel** on Trips, then **Download template** for a workbook with current location names and optional driver/vehicle IDs. Fill the **Trips** sheet and upload the `.xlsx` file. The **Examples** sheet is reference only and is never imported. A generic template is also available at `templates/Hyperlane_Trips_Template.xlsx`.

Required columns: `from_location`, `to_location`, `trip_date` (`YYYY-MM-DD`), `departure_time` (`HH:mm`, 24-hour local service time), and `fare_cad` (CAD per passenger, up to two decimal places). Optional columns: `status` (`draft` by default, or `open`), `driver_id`, and `vehicle_id`. Use the names of an active city and airport for the endpoints. Location matching ignores capitalization and extra spaces; unknown or ambiguous names are rejected. Blank assignments stay unassigned. Do not add formulas or rename columns.

Upload at most 500 trips / 2 MB. Review the preview and fix reported rows before selecting **Import trips**. The backend revalidates each trip, rejects matching route/date/time departures (including duplicates in the workbook), and commits the batch in one transaction. Failure rolls back every row. Import is restricted to admin writers and uses existing session/CSRF protection. After an uncertain network response, refresh Trips before retrying. Deploy both Admin and Hyper Core; no database migration is needed.

## Precise map references

Adding or editing a location/pickup point requires a precise map reference. Select a Google Maps suggestion or enter both latitude and longitude for an independently supplied meeting pin. A manual name alone cannot be saved. Existing records without map data must be located on their next edit; records with a saved reference retain it when reopened.

For pickup points, use **Find the exact pickup point** rather than the parent city/airport. Review the **View on Google Maps** link before saving. Changing the selected address/search text or parent location clears the previous reference. Selecting a Google place auto-fills latitude and longitude for review and locks both number fields against accidental edits. Use Edit coordinates to unlock the populated fields in place. The Google reference is replaced with a coordinate pin only when a coordinate value changes. For locations, a Google selection saves its Place ID and caches latitude and longitude. Reopening a location without cached coordinates resolves them using its saved Place ID.

Before deploying these Admin/Hyper Core changes to an existing database, apply `apps/hyper-core/database/migrations/20261214-catalog-map-locations.sql` and `apps/hyper-core/database/migrations/20261217-location-coordinate-cache.sql`. Bootstrapping does not modify columns on existing databases. The migration adds nullable fields so existing IDs and bookings are retained. New airport default pickup points inherit the selected airport reference; edit the pickup point separately if the actual shuttle entrance differs. Later airport edits do not silently relocate existing pickup points.

Hyper Core stops serving Google coordinates after 29 days and removes them through scheduled background work. Independently supplied pins retain numeric coordinates. Driver navigation can use the saved Place ID directly without resolving a city name or guessing a nearby place.
