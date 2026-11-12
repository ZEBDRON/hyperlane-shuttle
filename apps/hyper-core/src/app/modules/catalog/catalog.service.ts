import { BadRequestException, ConflictException, Injectable, NotFoundException, ValidationPipe } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Database } from '../../shared/database/database.module';
import { AirportInput, CityInput, LocationType, RouteInput, StopInput, TripInput, VehicleInput } from './catalog.dto';
import { CatalogRepository, CatalogResource } from './catalog.repository';

const inputs = {
  airports: AirportInput,
  cities: CityInput,
  stops: StopInput,
  routes: RouteInput,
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
      if (!id && resource === CatalogResource.Airports) {
        await this.repository.write(tx, CatalogResource.Stops, {
          point_type: 'airport', airport_id: savedId, name: values.name, is_default: 1, active: values.active,
        });
      }
      return this.repository.present(await this.repository.find(tx, resource, savedId));
    });
  }

  // Called by a booking writer inside its transaction when standard stops are selected.
  async requireRouteStop(tx: EntityManager, routeId: string, stopId: string, side: 'from' | 'to') {
    const route = await this.repository.find(tx, CatalogResource.Routes, routeId, true);
    const stop = await this.repository.find(tx, CatalogResource.Stops, stopId, true);
    const type = route?.[side === 'from' ? 'from_type' : 'to_type'];
    const owner = stop?.[type === 'airport' ? 'airport_id' : 'city_id'];
    const endpoint = route?.[side === 'from' ? 'from_id' : 'to_id'];
    if (!route?.active || !stop?.active || stop.point_type !== type || String(owner) !== String(endpoint)) {
      throw new BadRequestException('Stop does not match the selected route endpoint');
    }
  }

  private async requireLocation(tx: EntityManager, type: LocationType, id: string) {
    if (!await this.repository.find(tx, locationResource(type), id, true)) {
      throw new BadRequestException(`Unknown ${type}`);
    }
  }

  private async toColumns(
    tx: EntityManager, resource: CatalogResource, input: AirportInput | CityInput | StopInput | RouteInput | VehicleInput | TripInput, id?: string,
  ) {
    const active = input.active ? 1 : 0;
    switch (resource) {
      case CatalogResource.Airports: {
        const { name, code, region_name } = input as AirportInput;
        return { name, code: code ?? null, region_name: region_name ?? null, active };
      }
      case CatalogResource.Cities: {
        const { name, airport_id, region_name } = input as CityInput;
        if (airport_id) await this.requireLocation(tx, 'airport', airport_id);
        return { name, airport_id: airport_id ?? null, region_name: region_name ?? null, active };
      }
      case CatalogResource.Stops: {
        const { point_type, owner_id, name, address, is_default } = input as StopInput;
        await this.requireLocation(tx, point_type, owner_id);
        return {
          point_type, name, address: address ?? null, is_default: is_default ? 1 : 0, active,
          airport_id: point_type === 'airport' ? owner_id : null,
          city_id: point_type === 'city' ? owner_id : null,
        };
      }
      case CatalogResource.Routes: {
        const { airport_id, city_id, direction, route_name } = input as RouteInput;
        await this.requireLocation(tx, 'airport', airport_id);
        await this.requireLocation(tx, 'city', city_id);
        if (id) {
          const route = await this.repository.find(tx, resource, id);
          if (String(route.airport_id) !== airport_id || String(route.city_id) !== city_id || route.direction !== direction) {
            throw new ConflictException('Create a separate route to change endpoints');
          }
          return { route_name: route_name ?? null, active };
        }
        const [existing] = await tx.query(
          'SELECT id FROM shuttle_routes WHERE airport_id=? AND city_id=? AND direction=? LIMIT 1',
          [airport_id, city_id, direction],
        );
        if (existing) throw new ConflictException('A route with these endpoints already exists');
        const outbound = direction === 'airport_to_city';
        return {
          from_type: outbound ? 'airport' : 'city', from_id: outbound ? airport_id : city_id,
          to_type: outbound ? 'city' : 'airport', to_id: outbound ? city_id : airport_id,
          route_name: route_name ?? null, active,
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
        const { route_id, trip_date, departure_time, driver_id, vehicle_id, fare_cents, booking_cutoff_minutes, status, seat_capacity } = input as TripInput;
        const existing = id ? await this.repository.find(tx, resource, id) : undefined;
        if (existing) {
          if (String(existing.route_id) !== route_id || (status === 'completed' && existing.status !== 'completed')) {
            const [booking] = await tx.query('SELECT id FROM shuttle_bookings WHERE trip_id=? LIMIT 1 FOR UPDATE', [id]);
            if (booking) throw new ConflictException('Use the existing trip workflow for route changes or completion with attached bookings');
          }
        }
        if (!await this.repository.find(tx, CatalogResource.Routes, route_id, true)) throw new BadRequestException('Unknown route');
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
          route_id, trip_date, departure_time: `${departure_time}:00`,
          seat_capacity: capacity,
          driver_id: driver_id ?? null, vehicle_id: vehicle_id ?? null, fare,
          booking_cutoff_minutes, status, active,
        };
      }
    }
  }
}
