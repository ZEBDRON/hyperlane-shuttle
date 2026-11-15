import { BadRequestException, ConflictException, Injectable, NotFoundException, ValidationPipe } from '@nestjs/common';
import { EntityManager } from 'typeorm';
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
          point_type: 'airport', location_id: savedId, name: values.name, is_default: 1, active: values.active,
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
    const active = input.active ? 1 : 0;
    switch (resource) {
      case CatalogResource.Locations: {
        const { type, name, airport_id } = input as LocationInput;
        const existing = id ? await this.repository.find(tx, resource, id) : undefined;
        if (existing && existing.type !== type) throw new ConflictException('Location type cannot change');
        if (type === 'airport' && airport_id) throw new BadRequestException('Only a city can have an associated airport');
        if (airport_id) await this.requireLocation(tx, 'airport', airport_id);
        return { type, name, airport_id: airport_id ?? null, active };
      }
      case CatalogResource.Airports: {
        const { name } = input as AirportInput;
        return { type: 'airport', name, airport_id: null, active };
      }
      case CatalogResource.Cities: {
        const { name, airport_id } = input as CityInput;
        if (airport_id) await this.requireLocation(tx, 'airport', airport_id);
        return { type: 'city', name, airport_id: airport_id ?? null, active };
      }
      case CatalogResource.Stops: {
        const { point_type, owner_id, name, address, is_default } = input as StopInput;
        await this.requireLocation(tx, point_type, owner_id);
        return {
          point_type, name, address: address ?? null, is_default: is_default ? 1 : 0, active,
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
        const { airport_id, city_id, direction, trip_date, departure_time, driver_id, vehicle_id, fare_cents, booking_cutoff_minutes, status, seat_capacity } = input as TripInput;
        const existing = id ? await this.repository.find(tx, resource, id) : undefined;
        if (existing) {
          if ((String(existing.airport_id) !== airport_id || String(existing.city_id) !== city_id || existing.direction !== direction) || (status === 'completed' && existing.status !== 'completed')) {
            const [booking] = await tx.query('SELECT id FROM shuttle_bookings WHERE trip_id=? LIMIT 1 FOR UPDATE', [id]);
            if (booking) throw new ConflictException('Trip endpoints cannot change while bookings are attached. Use the existing trip workflow for completion');
          }
        }
        await this.requireLocation(tx, 'airport', airport_id);
        await this.requireLocation(tx, 'city', city_id);
        const outbound = direction === 'airport_to_city';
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
          const [driver] = await tx.query("SELECT id FROM shuttle_users WHERE id=? AND role='driver' FOR UPDATE", [driver_id]);
          if (!driver) throw new BadRequestException('Unknown driver');
        }
        const fare = `${Math.floor(fare_cents / 100)}.${String(fare_cents % 100).padStart(2, '0')}`;
        return {
          from_type: outbound ? 'airport' : 'city', from_location_id: outbound ? airport_id : city_id,
          to_type: outbound ? 'city' : 'airport', to_location_id: outbound ? city_id : airport_id,
          trip_date, departure_time: `${departure_time}:00`,
          seat_capacity: capacity,
          driver_id: driver_id ?? null, vehicle_id: vehicle_id ?? null, fare,
          booking_cutoff_minutes, status, active,
        };
      }
    }
  }
}
