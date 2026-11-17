-- Install the matching API and booking app first. Stop writers and verify a backup.
-- Saved-passenger notes are discarded; booking-specific traveller notes are retained.
-- Re-runnable on MariaDB. Saved-passenger IDs, owners, names, phones and timestamps remain.
ALTER TABLE shuttle_saved_passengers DROP COLUMN IF EXISTS notes;
