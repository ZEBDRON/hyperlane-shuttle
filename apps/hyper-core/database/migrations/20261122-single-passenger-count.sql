-- Stop the API and worker before applying this migration.
-- Existing passenger totals, IDs, contact history and booking links are retained.
-- Historical ages remain NULL because they were not previously captured.
ALTER TABLE shuttle_booking_passengers
  ADD COLUMN IF NOT EXISTS age INT DEFAULT NULL AFTER full_name;

ALTER TABLE shuttle_bookings
  DROP COLUMN IF EXISTS passenger_adult,
  DROP COLUMN IF EXISTS passenger_child,
  DROP COLUMN IF EXISTS passenger_infant;
