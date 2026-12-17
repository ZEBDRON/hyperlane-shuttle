ALTER TABLE shuttle_locations
  ADD COLUMN IF NOT EXISTS google_coordinates_expires_at datetime(3) DEFAULT NULL;
