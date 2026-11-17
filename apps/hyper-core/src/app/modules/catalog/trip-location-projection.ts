// Read-only API fields derived from the two location references.
export const tripLocationJoins = `JOIN shuttle_locations trip_from ON trip_from.id=t.from_location_id
  JOIN shuttle_locations trip_to ON trip_to.id=t.to_location_id`;
export const tripLocationProjection = {
  from_type: 'trip_from.type',
  to_type: 'trip_to.type',
  city_id: "CASE WHEN trip_from.type='city' THEN t.from_location_id WHEN trip_to.type='city' THEN t.to_location_id END",
  direction: "CASE WHEN trip_from.type='airport' AND trip_to.type='city' THEN 'airport_to_city' WHEN trip_from.type='city' AND trip_to.type='airport' THEN 'city_to_airport' END",
};
