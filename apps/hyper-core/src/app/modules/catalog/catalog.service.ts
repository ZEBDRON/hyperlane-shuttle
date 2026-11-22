import { BadRequestException, ConflictException, Injectable, NotFoundException, ValidationPipe } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { assertTransition } from '../../shared/database/transitions';
import { Database } from '../../shared/database/database.module';
import { AirportInput, CityInput, LocationInput, LocationType, StopInput, TripInput, VehicleInput } from './catalog.dto';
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
        });
      }
      return this.repository.present(await this.repository.find(tx, resource, savedId));
    });
  }

  private async requireLocation(tx: EntityManager, type: LocationType, id: string) {
    if (!await this.repository.find(tx, locationResource(type), id, true)) {
      throw new BadRequestException(`Unknown ${type}`);
    }
  }

  private async toColumns(
    tx: EntityManager, resource: CatalogResource, input: LocationInput | AirportInput | CityInput | StopInput | VehicleInput | TripInput, id?: string,
  ) {
    const active = 'active' in input && input.active ? 1 : 0;
    switch (resource) {
      case CatalogResource.Locations: {
        const { type, name } = input as LocationInput;
        const existing = id ? await this.repository.find(tx, resource, id) : undefined;
        if (existing && existing.type !== type) throw new ConflictException('Location type cannot change');
        return { type, name, active };
      }
      case CatalogResource.Airports: {
        const { name } = input as AirportInput;
        return { type: 'airport', name, active };
      }
      case CatalogResource.Cities: {
        const { name } = input as CityInput;
        return { type: 'city', name, active };
      }
      case CatalogResource.Stops: {
        const { point_type, owner_id, name, is_default } = input as StopInput;
        await this.requireLocation(tx, point_type, owner_id);
        return {
          name, is_default: is_default ? 1 : 0, active,
          location_id: owner_id,
        };
      }
      case CatalogResource.Vehicles: {
        const { unit_number, plate_number, make_model, colour, passenger_capacity, description } = input as VehicleInput;
        return {
          unit_number, plate_number: plate_number ?? null, make_model: make_model ?? null,
          colour: colour ?? null, passenger_capacity, description: description ?? null, active,
        };
      }
      case CatalogResource.Trips: {
        const { from_location_id, to_location_id, trip_date, departure_time, driver_id, vehicle_id, fare_cents, status, seat_capacity, estimated_departure_at } = input as TripInput;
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
          locations.set(locationId, String(location.type));
        }
        const fromType = locations.get(from_location_id);
        const toType = locations.get(to_location_id);
        if (!['airport', 'city'].includes(String(fromType)) || !['airport', 'city'].includes(String(toType)) || fromType === toType) {
          throw new BadRequestException('Choose an airport and a city');
        }
        const vehicle = vehicle_id ? await this.repository.find(tx, CatalogResource.Vehicles, vehicle_id, true) : undefined;
        if (vehicle_id && !vehicle) throw new BadRequestException('Unknown vehicle');
        const capacity = seat_capacity ?? (existing ? Number(existing.seat_capacity) : Number(vehicle?.passenger_capacity));
        if (!Number.isInteger(capacity) || capacity < 1) throw new BadRequestException('Seat capacity is required');
        if (vehicle && capacity > Number(vehicle.passenger_capacity)) {
          throw new BadRequestException('Seat capacity exceeds vehicle capacity');
        }
        if (id) {
          const [seats] = await tx.query(`SELECT COALESCE(SUM(passenger_total),0) AS reserved
            FROM shuttle_bookings WHERE trip_id=? AND status IN ('pending_payment','pending_confirmation','confirmed')`, [id]);
          if (Number(seats.reserved) > capacity) throw new ConflictException('Seat capacity is below reserved seats');
        }
        if (driver_id) {
          const [driver] = await tx.query("SELECT id FROM shuttle_drivers WHERE id=? FOR UPDATE", [driver_id]);
          if (!driver) throw new BadRequestException('Unknown driver');
        }
        const fare = `${Math.floor(fare_cents / 100)}.${String(fare_cents % 100).padStart(2, '0')}`;
        return {
          from_location_id, to_location_id,
          trip_date, departure_time: `${departure_time}:00`,
          seat_capacity: capacity,
          driver_id: driver_id ?? null, vehicle_id: vehicle_id ?? null, fare,
          status, estimated_departure_at: estimate,
        };
      }
    }
  }
}
