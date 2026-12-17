import { BadRequestException, ConflictException, Injectable, NotFoundException, ValidationPipe } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { assertTransition } from '../../shared/database/transitions';
import { Database } from '../../shared/database/database.module';
import { AirportInput, CityInput, LocationInput, LocationType, StopInput, TripStatusInput, TripInput, VehicleInput } from './catalog.dto';
import { CatalogRepository, CatalogResource } from './catalog.repository';

const inputs = {
  locations: LocationInput,
  airports: AirportInput,
  cities: CityInput,
  stops: StopInput,
  vehicles: VehicleInput,
  trips: TripInput,
};

function locationResource(type: LocationType) {
  return type === 'airport' ? CatalogResource.Airports : CatalogResource.Cities;
}

@Injectable()
export class CatalogService {
  private readonly validation = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });

  constructor(private readonly db: Database, private readonly repository: CatalogRepository) {}

  async importTrips(trips: TripInput[]) {
    return this.db.transaction(async tx => {
      const ids: string[] = [];
      for (const [index, trip] of trips.entries()) {
        try {
          const values = await this.toColumns(tx, CatalogResource.Trips, trip, undefined, true);
          const [duplicate] = await tx.query(`SELECT id FROM shuttle_trips WHERE from_location_id=? AND to_location_id=?
            AND trip_date=? AND departure_time=? LIMIT 1 FOR UPDATE`, [values.from_location_id, values.to_location_id, values.trip_date, values.departure_time]);
          if (duplicate) throw new ConflictException('A trip already exists for this route, date and departure time');
          ids.push(await this.repository.write(tx, CatalogResource.Trips, values));
        } catch (error) {
          if (error instanceof BadRequestException || error instanceof ConflictException) {
            throw new BadRequestException(`Trip ${index + 1}: ${error.message}. No trips were imported.`);
          }
          throw error;
        }
      }
      return { imported: ids.length, ids };
    });
  }

  async setTripStatus(id: string, input: TripStatusInput) {
    return this.db.transaction(async tx => {
      const trip = await this.repository.find(tx, CatalogResource.Trips, id, true);
      if (!trip) throw new NotFoundException('Trip not found');
      assertTransition('trip', String(trip.status), input.status);
      if (input.status === 'draft' && trip.status !== 'draft') {
        const [booking] = await tx.query('SELECT id FROM shuttle_bookings WHERE trip_id=? LIMIT 1 FOR UPDATE', [id]);
        if (booking) throw new ConflictException('Published trips cannot return to draft while bookings are attached');
      }
      await this.repository.write(tx, CatalogResource.Trips, { status: input.status }, id);
      return { id, status: input.status };
    });
  }

  async save(resource: CatalogResource, body: unknown, id?: string) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Expected a catalog item object');
    const input = await this.validation.transform(body, { type: 'body', metatype: inputs[resource] });
    return this.db.transaction(async tx => {
      if (id && !await this.repository.find(tx, resource, id, true)) throw new NotFoundException('Catalog item not found');
      const values = await this.toColumns(tx, resource, input, id);
      const savedId = await this.repository.write(tx, resource, values, id);
      if (!id && (resource === CatalogResource.Airports || (resource === CatalogResource.Locations && values.type === 'airport'))) {
        await this.repository.write(tx, CatalogResource.Stops, {
          location_id: savedId, name: values.name, is_default: 1, active: values.active,
          google_place_id: values.google_place_id,
          latitude: values.google_place_id ? null : values.latitude,
          longitude: values.google_place_id ? null : values.longitude,
        });
      }
      return this.repository.present(await this.repository.find(tx, resource, savedId));
    });
  }

  private async mapColumns(tx: EntityManager, resource: CatalogResource, input: LocationInput | AirportInput | CityInput | StopInput, id?: string) {
    const map = input.map;
    const isLocation = resource !== CatalogResource.Stops;
    const placeId = map?.placeId?.trim() || null;
    const latitude = map?.latitude;
    const longitude = map?.longitude;
    const hasCoordinates = latitude != null && longitude != null;
    if (!map || (isLocation && placeId && latitude == null && longitude == null && id)) {
      const existing = id ? await this.repository.find(tx, resource, id) : undefined;
      const hasSavedReference = existing?.google_place_id || (existing?.latitude != null && existing?.longitude != null);
      if (hasSavedReference && (!map || existing.google_place_id === placeId)) {
        return {
          google_place_id: existing.google_place_id ?? null,
          latitude: existing.latitude ?? null,
          longitude: existing.longitude ?? null,
          ...(isLocation ? { google_coordinates_expires_at: existing.google_coordinates_expires_at ?? null } : {}),
        };
      }
      if (!map) throw new BadRequestException('Select a precise Google Maps location or enter a latitude and longitude before saving.');
    }
    if ((latitude != null) !== (longitude != null) || (!placeId && !hasCoordinates) || (!isLocation && placeId && hasCoordinates)) {
      throw new BadRequestException('Enter both latitude and longitude for a pin, or select a Google Maps place.');
    }
    // Allow a day for scheduled cleanup before the Google coordinate cache reaches 30 days.
    const expiresAt = placeId && hasCoordinates
      ? new Date(Date.now() + 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 23).replace('T', ' ')
      : null;
    return {
      google_place_id: placeId,
      latitude: latitude == null ? null : Number(latitude.toFixed(8)),
      longitude: longitude == null ? null : Number(longitude.toFixed(8)),
      ...(isLocation ? { google_coordinates_expires_at: expiresAt } : {}),
    };
  }

  private async requireLocation(tx: EntityManager, type: LocationType, id: string) {
    if (!await this.repository.find(tx, locationResource(type), id, true)) {
      throw new BadRequestException(`Unknown ${type}`);
    }
  }

  private async toColumns(
    tx: EntityManager, resource: CatalogResource, input: LocationInput | AirportInput | CityInput | StopInput | VehicleInput | TripInput, id?: string, requireActive = false,
  ): Promise<Record<string, string | number | boolean | null>> {
    const active = 'active' in input && input.active ? 1 : 0;
    switch (resource) {
      case CatalogResource.Locations: {
        const { type, name } = input as LocationInput;
        const existing = id ? await this.repository.find(tx, resource, id) : undefined;
        if (existing && existing.type !== type) throw new ConflictException('Location type cannot change');
        return { type, name, active, ...await this.mapColumns(tx, resource, input as LocationInput, id) };
      }
      case CatalogResource.Airports: {
        const { name } = input as AirportInput;
        return { type: 'airport', name, active, ...await this.mapColumns(tx, resource, input as AirportInput, id) };
      }
      case CatalogResource.Cities: {
        const { name } = input as CityInput;
        return { type: 'city', name, active, ...await this.mapColumns(tx, resource, input as CityInput, id) };
      }
      case CatalogResource.Stops: {
        const { point_type, owner_id, name, is_default, street_address, meeting_instructions } = input as StopInput;
        await this.requireLocation(tx, point_type, owner_id);
        return {
          name, is_default: is_default ? 1 : 0, active,
          ...(street_address !== undefined ? { street_address: street_address?.trim() || null } : {}),
          ...(meeting_instructions !== undefined ? { meeting_instructions: meeting_instructions?.trim() || null } : {}),
          ...await this.mapColumns(tx, resource, input as StopInput, id),
          location_id: owner_id,
        };
      }
      case CatalogResource.Vehicles: {
        const { unit_number, plate_number, make_model, colour, passenger_capacity, description } = input as VehicleInput;
        if (id) {
          const [overbooked] = await tx.query(`SELECT t.id FROM shuttle_trips t JOIN shuttle_bookings b ON b.trip_id=t.id
            WHERE t.vehicle_id=? AND b.status IN ('pending_payment','pending_confirmation','confirmed')
            GROUP BY t.id HAVING SUM(b.passenger_total)>? LIMIT 1`, [id, passenger_capacity]);
          if (overbooked) throw new ConflictException('Vehicle capacity is below reserved seats on an assigned trip');
        }
        return {
          unit_number, plate_number: plate_number ?? null, make_model: make_model ?? null,
          colour: colour ?? null, passenger_capacity, description: description ?? null, active,
        };
      }
      case CatalogResource.Trips: {
        const { from_location_id, to_location_id, trip_date, departure_time, driver_id, vehicle_id, fare_cents, status, estimated_departure_at } = input as TripInput;
        const existing = id ? await this.repository.find(tx, resource, id) : undefined;
        if (existing) {
          assertTransition('trip', String(existing.status), status);
          if (String(existing.from_location_id) !== from_location_id || String(existing.to_location_id) !== to_location_id || (status === 'draft' && existing.status !== 'draft')) {
            const [booking] = await tx.query('SELECT id FROM shuttle_bookings WHERE trip_id=? LIMIT 1 FOR UPDATE', [id]);
            if (booking) throw new ConflictException('Trip endpoints cannot change and published trips cannot return to draft while bookings are attached');
          }
        }
        if (!existing && !['draft', 'open'].includes(status)) throw new BadRequestException('New trips must be draft or open');
        const estimate = estimated_departure_at ? estimated_departure_at.replace('T', ' ') + ':00' : null;
        if (estimate && estimate <= `${trip_date} ${departure_time}:00`) throw new BadRequestException('Estimated departure must be later than the scheduled departure');
        if (from_location_id === to_location_id) throw new BadRequestException('Departure and destination must be different');
        const locations = new Map<string, string>();
        for (const locationId of [from_location_id, to_location_id].sort((a, b) => Number(a) - Number(b))) {
          const location = await this.repository.find(tx, CatalogResource.Locations, locationId, true);
          if (!location) throw new BadRequestException('Unknown trip location');
          if (requireActive && Number(location.active) !== 1) throw new BadRequestException('Choose active trip locations');
          locations.set(locationId, String(location.type));
        }
        const fromType = locations.get(from_location_id);
        const toType = locations.get(to_location_id);
        if (!['airport', 'city'].includes(String(fromType)) || !['airport', 'city'].includes(String(toType)) || fromType === toType) {
          throw new BadRequestException('Choose an airport and a city');
        }
        const vehicle = vehicle_id ? await this.repository.find(tx, CatalogResource.Vehicles, vehicle_id, true) : undefined;
        if (vehicle_id && !vehicle) throw new BadRequestException('Unknown vehicle');
        if (requireActive && vehicle && Number(vehicle.active) !== 1) throw new BadRequestException('Choose an active vehicle');
        if (id && vehicle) {
          const [seats] = await tx.query(`SELECT COALESCE(SUM(passenger_total),0) AS reserved
            FROM shuttle_bookings WHERE trip_id=? AND status IN ('pending_payment','pending_confirmation','confirmed')`, [id]);
          if (Number(seats.reserved) > Number(vehicle.passenger_capacity)) throw new ConflictException('Vehicle capacity is below reserved seats');
        }
        if (driver_id) {
          const [driver] = await tx.query("SELECT id,is_active FROM shuttle_drivers WHERE id=? FOR UPDATE", [driver_id]);
          if (!driver) throw new BadRequestException('Unknown driver');
          if (requireActive && Number(driver.is_active) !== 1) throw new BadRequestException('Choose an active driver');
        }
        const fare = `${Math.floor(fare_cents / 100)}.${String(fare_cents % 100).padStart(2, '0')}`;
        return {
          from_location_id, to_location_id,
          trip_date, departure_time: `${departure_time}:00`,
          driver_id: driver_id ?? null, vehicle_id: vehicle_id ?? null, fare,
          status, estimated_departure_at: estimate,
        };
      }
    }
  }
}
