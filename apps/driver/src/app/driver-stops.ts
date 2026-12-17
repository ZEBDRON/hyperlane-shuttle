import type { DriverMapLocation, DriverNavigation, DriverPassenger, DriverPassengerAction } from '@hyperlane-shuttle/api-contracts';

type Party = DriverNavigation['bookings'][number];

export interface DriverStop {
  key: string;
  action: DriverPassengerAction;
  location: DriverMapLocation | null;
  parties: Party[];
}

export function groupDriverStops(bookings: Party[]): DriverStop[] {
  const stops = new Map<string, DriverStop>();
  // Both directions use the booked pickup first and booked drop-off second.
  for (const action of ['pickup', 'dropoff'] as const) {
    for (const booking of bookings) {
      const location = booking[action];
      const key = action + ':' + (location?.key ?? 'missing:' + booking.bookingId);
      let stop = stops.get(key);
      if (!stop) {
        stop = { key, action, location, parties: [] };
        stops.set(key, stop);
      }
      stop.parties.push(booking);
    }
  }
  return [...stops.values()];
}

export function passengerResolved(passenger: DriverPassenger, action: DriverPassengerAction) {
  if (passenger.status === 'no_show' || passenger.status === 'cancelled') return true;
  return action === 'pickup' ? passenger.status === 'checked_in' : passenger.droppedOff;
}

export function stopResolved(stop: DriverStop) {
  return stop.parties.every(party => party.passengers.length >= party.passengerTotal &&
    party.passengers.every(passenger => passengerResolved(passenger, stop.action)));
}

export function mapsDirections(location: DriverMapLocation | null) {
  if (!location) return null;
  const { latitude, longitude, name } = location;
  const placeId = location.placeId?.trim();
  const address = location.address?.trim();
  const coordinates = latitude != null && longitude != null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  if (!coordinates && !placeId) {
    if (!address) return null;
    const params = new URLSearchParams({ api: '1', query: address });
    return { url: 'https://www.google.com/maps/search/?' + params, precise: false };
  }

  const destination = coordinates ? `${latitude},${longitude}` : address || name;
  const params = new URLSearchParams({ api: '1', destination, travelmode: 'driving', dir_action: 'navigate' });
  if (placeId && !coordinates) params.set('destination_place_id', placeId);
  return { url: 'https://www.google.com/maps/dir/?' + params, precise: true };
}
