ALTER TABLE shuttle_pickup_points
  ADD COLUMN IF NOT EXISTS street_address varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS meeting_instructions varchar(500) DEFAULT NULL;

ALTER TABLE shuttle_booking_passengers
  ADD COLUMN IF NOT EXISTS dropped_off_at datetime DEFAULT NULL;
