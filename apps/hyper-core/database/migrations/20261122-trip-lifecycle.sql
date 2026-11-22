-- Apply while the API and worker are stopped. Back up the database first.
-- Keeps trip IDs, assignments and booking/payment references unchanged.
DELIMITER //
DROP PROCEDURE IF EXISTS simplify_trip_lifecycle//
CREATE PROCEDURE simplify_trip_lifecycle()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='shuttle_trips is missing; initialize the baseline schema first';
  END IF;
  IF EXISTS (SELECT 1 FROM shuttle_trips WHERE status IS NULL OR status NOT IN ('draft','scheduled','open','full','delayed','departed','completed','cancelled')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unexpected trip status; resolve before migrating';
  END IF;

  ALTER TABLE shuttle_trips
    ADD COLUMN IF NOT EXISTS estimated_departure_at DATETIME DEFAULT NULL,
    MODIFY COLUMN status ENUM('draft','scheduled','open','full','delayed','departed','completed','cancelled') NOT NULL DEFAULT 'draft';

  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='active') THEN
    -- Preserve terminal/in-progress history; unpublished pre-departure trips become drafts.
    UPDATE shuttle_trips SET status='draft'
      WHERE COALESCE(active,1)=0 AND status IN ('scheduled','open','full','delayed');
  END IF;
  -- Legacy delayed trips have no recorded estimate: staff must supply the actual new time.
  UPDATE shuttle_trips SET status='open' WHERE status IN ('scheduled','full','delayed');
  ALTER TABLE shuttle_trips
    DROP COLUMN IF EXISTS active,
    MODIFY COLUMN status ENUM('draft','open','departed','completed','cancelled') NOT NULL DEFAULT 'draft';
END//
CALL simplify_trip_lifecycle()//
DROP PROCEDURE simplify_trip_lifecycle//
DELIMITER ;
