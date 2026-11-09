// Generated route columns defined in database/schema.sql.
const airportToCity = "from_type='airport' AND to_type='city'";
const cityToAirport = "from_type='city' AND to_type='airport'";
export const routeProjection = {
  airport_id: `CASE WHEN ${airportToCity} THEN from_id WHEN ${cityToAirport} THEN to_id END`,
  city_id: `CASE WHEN ${airportToCity} THEN to_id WHEN ${cityToAirport} THEN from_id END`,
  direction: `CASE WHEN ${airportToCity} THEN 'airport_to_city' WHEN ${cityToAirport} THEN 'city_to_airport' END`,
};
