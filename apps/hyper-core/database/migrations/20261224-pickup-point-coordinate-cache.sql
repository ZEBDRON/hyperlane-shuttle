ALTER TABLE shuttle_pickup_points
  ADD COLUMN IF NOT EXISTS google_coordinates_expires_at datetime(3) DEFAULT NULL;
