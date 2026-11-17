-- Nonunique covering indexes for seat availability and promotion usage.
-- Preserves bookings and existing indexes; safe to re-run.
ALTER TABLE shuttle_bookings
  ADD INDEX IF NOT EXISTS idx_bookings_trip_seats
    (trip_id, status, passenger_total),
  ADD INDEX IF NOT EXISTS idx_bookings_promo_usage
    (promo_code, status, discount_amount);
