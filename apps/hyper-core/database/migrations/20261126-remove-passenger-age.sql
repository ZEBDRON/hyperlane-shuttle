-- Stop the API and worker before applying; deploy the matching apps and API together.
-- This permanently removes previously captured ages. Passenger IDs, names,
-- booking links and check-in history are retained. Safe to run again.
ALTER TABLE shuttle_booking_passengers
  DROP COLUMN IF EXISTS age;
