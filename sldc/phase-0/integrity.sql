-- duplicate_routes
SELECT from_type,from_id,to_type,to_id,COUNT(*) AS copies,GROUP_CONCAT(id ORDER BY id) AS route_ids FROM shuttle_routes GROUP BY from_type,from_id,to_type,to_id HAVING COUNT(*)>1;
-- route_scope_and_endpoints
SELECT r.id FROM shuttle_routes r LEFT JOIN shuttle_airports fa ON r.from_type='airport' AND fa.id=r.from_id LEFT JOIN shuttle_cities fc ON r.from_type='city' AND fc.id=r.from_id LEFT JOIN shuttle_airports ta ON r.to_type='airport' AND ta.id=r.to_id LEFT JOIN shuttle_cities tc ON r.to_type='city' AND tc.id=r.to_id WHERE NOT ((r.from_type='airport' AND r.to_type='city') OR (r.from_type='city' AND r.to_type='airport')) OR (fa.id IS NULL AND fc.id IS NULL) OR (ta.id IS NULL AND tc.id IS NULL);
-- conflicting_trip_times
SELECT id,departure_time,departure_minutes,departure_time_text FROM shuttle_trips WHERE departure_time IS NULL OR TIME_TO_SEC(departure_time)<0 OR TIME_TO_SEC(departure_time)>=86400 OR (departure_minutes IS NOT NULL AND (departure_minutes<0 OR departure_minutes>=1440 OR departure_minutes*60<>TIME_TO_SEC(departure_time))) OR (NULLIF(TRIM(departure_time_text),'') IS NOT NULL AND (TRIM(departure_time_text) NOT REGEXP '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' OR TIME_TO_SEC(STR_TO_DATE(TRIM(departure_time_text),'%H:%i'))<>TIME_TO_SEC(departure_time)));
-- passenger_totals
SELECT b.id,b.passenger_adult,b.passenger_child,b.passenger_infant,b.passenger_total,COUNT(p.id) AS manifest_rows FROM shuttle_bookings b LEFT JOIN shuttle_booking_passengers p ON p.booking_id=b.id GROUP BY b.id,b.passenger_adult,b.passenger_child,b.passenger_infant,b.passenger_total HAVING b.passenger_total<>b.passenger_adult+b.passenger_child+b.passenger_infant OR b.passenger_total<>COUNT(p.id) OR b.passenger_adult<0 OR b.passenger_child<0 OR b.passenger_infant<0 OR b.passenger_total<1;
-- standard_stop_owners
SELECT id,airport_id,city_id FROM shuttle_pickup_points WHERE user_address_id IS NULL AND ((airport_id IS NULL AND city_id IS NULL) OR (airport_id IS NOT NULL AND city_id IS NOT NULL));
-- charter_links
SELECT pc.id,COUNT(b.id) AS matching_bookings FROM shuttle_private_charter_bookings pc LEFT JOIN shuttle_bookings b ON b.booking_number=pc.booking_number GROUP BY pc.id HAVING COUNT(b.id)<>1;
-- duplicate_charter_numbers
SELECT COUNT(*) AS copies,GROUP_CONCAT(id ORDER BY id) AS charter_ids FROM shuttle_private_charter_bookings GROUP BY booking_number HAVING COUNT(*)>1;
-- charter_mode_mismatch
SELECT b.id,pc.id AS charter_id FROM shuttle_bookings b LEFT JOIN shuttle_private_charter_bookings pc ON pc.booking_number=b.booking_number WHERE (b.service_mode='private_charter' AND pc.id IS NULL) OR (b.service_mode<>'private_charter' AND pc.id IS NOT NULL);
-- pickup_address_links
SELECT b.id,b.pickup_address_id,p.user_address_id AS indirect_address_id FROM shuttle_bookings b LEFT JOIN shuttle_pickup_points p ON p.id=b.pickup_point_id LEFT JOIN shuttle_user_addresses a ON a.id=COALESCE(b.pickup_address_id,p.user_address_id) WHERE (p.user_address_id IS NOT NULL AND NOT (b.pickup_address_id<=>p.user_address_id)) OR (b.pickup_address_id IS NOT NULL AND p.id IS NOT NULL AND p.user_address_id IS NULL) OR (a.id IS NOT NULL AND a.user_id<>b.user_id) OR (b.service_mode='shuttle' AND b.pickup_point_id IS NULL AND b.pickup_address_id IS NULL);
-- dropoff_address_links
SELECT b.id,b.dropoff_address_id,p.user_address_id AS indirect_address_id FROM shuttle_bookings b LEFT JOIN shuttle_pickup_points p ON p.id=b.dropoff_point_id LEFT JOIN shuttle_user_addresses a ON a.id=COALESCE(b.dropoff_address_id,p.user_address_id) WHERE (p.user_address_id IS NOT NULL AND NOT (b.dropoff_address_id<=>p.user_address_id)) OR (b.dropoff_address_id IS NOT NULL AND p.id IS NOT NULL AND p.user_address_id IS NULL) OR (a.id IS NOT NULL AND a.user_id<>b.user_id) OR (b.service_mode='shuttle' AND b.dropoff_point_id IS NULL AND b.dropoff_address_id IS NULL);
-- unsettled_checkout_inventory
SELECT status,payment_status,COUNT(*) AS bookings,SUM(stripe_session_id IS NOT NULL AND stripe_session_id<>'') AS with_session,SUM(stripe_payment_intent IS NOT NULL AND stripe_payment_intent<>'') AS with_intent FROM shuttle_bookings GROUP BY status,payment_status;
