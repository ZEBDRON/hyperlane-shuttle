-- Apply before deploying the updated API and worker. Existing passengers are retained.
ALTER TABLE shuttle_booking_passengers
  ADD COLUMN IF NOT EXISTS email VARCHAR(255) DEFAULT NULL AFTER phone;
