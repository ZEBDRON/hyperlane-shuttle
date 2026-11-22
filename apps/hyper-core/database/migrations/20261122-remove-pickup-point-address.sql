-- Removes standard-stop street addresses only. Custom booking addresses remain intact.
-- Back up first; deploy the matching API, admin and booking changes together.
ALTER TABLE shuttle_pickup_points DROP COLUMN IF EXISTS address;
