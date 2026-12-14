-- Apply before deploying Hyper Core/Admin. Existing records remain unlocated until reviewed.
-- Google Place IDs persist; coordinates are for independently supplied meeting pins.
ALTER TABLE shuttle_locations
  ADD COLUMN IF NOT EXISTS google_place_id varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS latitude decimal(10,8) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS longitude decimal(11,8) DEFAULT NULL;
ALTER TABLE shuttle_pickup_points
  ADD COLUMN IF NOT EXISTS google_place_id varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS latitude decimal(10,8) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS longitude decimal(11,8) DEFAULT NULL;
