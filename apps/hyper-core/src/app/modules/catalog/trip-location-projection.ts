// Location projections shared by scheduled trips and historical charters.
const airportToCity = "from_type='airport' AND to_type='city'";
const cityToAirport = "from_type='city' AND to_type='airport'";
export const tripLocationProjection = {
  airport_id: `CASE WHEN ${airportToCity} THEN from_location_id WHEN ${cityToAirport} THEN to_location_id END`,
  city_id: `CASE WHEN ${airportToCity} THEN to_location_id WHEN ${cityToAirport} THEN from_location_id END`,
  direction: `CASE WHEN ${airportToCity} THEN 'airport_to_city' WHEN ${cityToAirport} THEN 'city_to_airport' END`,
};
