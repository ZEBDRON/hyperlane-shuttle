-- Apply after 20261214-driver-stop-progress.sql with booking writers stopped.
ALTER TABLE shuttle_booking_passengers
  MODIFY COLUMN checkin_status enum('pending','checked_in','no_show','cancelled','boarded','dropped_off') NOT NULL DEFAULT 'pending';

UPDATE shuttle_booking_passengers
SET checkin_status = CASE WHEN dropped_off_at IS NULL THEN 'boarded' ELSE 'dropped_off' END
WHERE checkin_status = 'checked_in';

ALTER TABLE shuttle_booking_passengers
  MODIFY COLUMN checkin_status enum('pending','boarded','dropped_off','no_show','cancelled') NOT NULL DEFAULT 'pending';
