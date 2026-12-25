import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CatalogQuery } from './catalog.dto';
import { tripLocationJoins, tripLocationProjection } from './trip-location-projection';

export enum CatalogResource {
  Locations = 'locations',
  Airports = 'airports',
  Cities = 'cities',
  Stops = 'stops',
  Vehicles = 'vehicles',
  Trips = 'trips',
}

const locationColumns = ['id', 'type', 'name', 'active', 'google_place_id', 'google_coordinates_expires_at',
  ...['latitude', 'longitude'].map(column =>
    `CASE WHEN google_coordinates_expires_at <= UTC_TIMESTAMP(3) THEN NULL ELSE ${column} END AS ${column}`),
].join(',');

const tables: Record<CatalogResource, { name: string; columns: string }> = {
  locations: { name: 'shuttle_locations', columns: locationColumns },
  airports: { name: 'shuttle_locations', columns: locationColumns },
  cities: { name: 'shuttle_locations', columns: locationColumns },
  stops: { name: 'shuttle_pickup_points', columns: 'id,location_id,name,is_default,active,google_place_id,google_coordinates_expires_at,street_address,meeting_instructions' },
  vehicles: { name: 'shuttle_vehicles', columns: 'id,unit_number,plate_number,make_model,colour,passenger_capacity,description,active' },
  trips: {
    name: 'shuttle_trips',
    columns: 'id,from_location_id,to_location_id,trip_date,departure_time,driver_id,vehicle_id,fare,status,estimated_departure_at',
  },
};

const vancouverClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

type CatalogRow = Record<string, string | number | boolean | null>;

@Injectable()
export class CatalogRepository {
  constructor(private readonly db: DataSource) {}

  async list(resource: CatalogResource, query: CatalogQuery, publicRead: boolean) {
    const offset = (query.page - 1) * query.pageSize;
    if (!Number.isSafeInteger(offset)) throw new BadRequestException('Page is out of range');
    const { name, columns } = tables[resource];
    const where = ['1=1'];
    if (resource === CatalogResource.Airports) where.push("type='airport'");
    if (resource === CatalogResource.Cities) where.push("type='city'");
    const params: string[] = [];
    if (publicRead && resource !== CatalogResource.Trips) where.push(resource === CatalogResource.Stops ? 'p.active=1' : 'active=1');
    if (resource === CatalogResource.Trips) {
      if (query.city_id) { where.push(tripLocationProjection.city_id + '=?'); params.push(query.city_id); }
      for (const key of ['from_location_id', 'to_location_id'] as const) {
        if (query[key]) { where.push('t.' + key + '=?'); params.push(query[key]); }
      }
      if (query.trip_date) { where.push('t.trip_date=?'); params.push(query.trip_date); }
      if (!publicRead) {
        if (query.status) { where.push('t.status=?'); params.push(query.status); }
        if (query.assignment) {
          where.push("t.status IN ('open','departed','completed')");
          where.push(query.assignment === 'driver' ? 't.driver_id IS NULL' : 't.vehicle_id IS NULL');
        }
        if (query.q) {
          where.push("LOCATE(LOWER(?),LOWER(CONCAT_WS(' ',t.id,trip_from.name,trip_to.name,trip_driver.full_name,trip_vehicle.unit_number,trip_vehicle.make_model,trip_vehicle.plate_number)))>0");
          params.push(query.q);
        }
      }
      if (publicRead) {
        where.push("t.status='open' AND t.departure_time IS NOT NULL");
        where.push('(t.vehicle_id IS NULL OR EXISTS (SELECT 1 FROM shuttle_vehicles available_vehicle WHERE available_vehicle.id=t.vehicle_id AND available_vehicle.active=1))');
        const clock = Object.fromEntries(vancouverClock.formatToParts(new Date()).map(part => [part.type, part.value]));
        where.push('COALESCE(t.estimated_departure_at,TIMESTAMP(t.trip_date,t.departure_time)) > TIMESTAMP(?,?)');
        const today = `${clock.year}-${clock.month}-${clock.day}`;
        params.push(today, `${clock.hour}:${clock.minute}:${clock.second}`);
        where.push("trip_from.active=1 AND trip_to.active=1 AND trip_from.type<>trip_to.type");
      }
    }
    const filter = where.join(' AND ');
    let order = resource === CatalogResource.Trips ? 't.trip_date,t.departure_time,t.id' : resource === CatalogResource.Stops ? 'p.id' : 'id';
    if (resource === CatalogResource.Trips && !publicRead && query.sort) {
      const sorts: Record<string, string[]> = {
        route: ['trip_from.name', 'trip_to.name'],
        departure: ['t.trip_date', 't.departure_time'],
        driver: ["COALESCE(trip_driver.full_name,'Unassigned')"],
        vehicle: ["COALESCE(trip_vehicle.unit_number,'Unassigned')"],
        bookings: ['booking_count'],
        status: ['CAST(t.status AS CHAR)'],
      };
      const direction = query.order === 'desc' ? 'DESC' : 'ASC';
      const expressions = sorts[query.sort];
      if (!expressions) throw new BadRequestException('Invalid trip sort column');
      order = [...expressions, 't.id'].map(expression => `${expression} ${direction}`).join(',');
    }
    // Keep staff assignments out of the public schedule.
    const selection = publicRead && resource === CatalogResource.Trips
      ? 'id,from_location_id,to_location_id,trip_date,departure_time,fare,status,estimated_departure_at'
      : publicRead && resource === CatalogResource.Stops
        ? 'id,location_id,name,is_default,active,google_place_id'
        : columns;
    const staffJoins = !publicRead ? 'LEFT JOIN shuttle_drivers trip_driver ON trip_driver.id=t.driver_id LEFT JOIN shuttle_vehicles trip_vehicle ON trip_vehicle.id=t.vehicle_id' : '';
    const source = resource === CatalogResource.Trips ? `${name} t ${tripLocationJoins} ${staffJoins}` : resource === CatalogResource.Stops ? `${name} p JOIN shuttle_locations stop_location ON stop_location.id=p.location_id` : name;
    let projectedSelection = resource === CatalogResource.Trips ? this.tripSelection(selection) : resource === CatalogResource.Stops ? this.stopSelection(selection) : selection;
    if (resource === CatalogResource.Trips && !publicRead) {
      projectedSelection += ',(SELECT COUNT(*) FROM shuttle_bookings trip_bookings WHERE trip_bookings.trip_id=t.id) AS booking_count';
    }
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query(`SELECT COUNT(*) AS total FROM ${source} WHERE ${filter}`, params);
      const rows: CatalogRow[] = await tx.query(
        `SELECT ${projectedSelection} FROM ${source} WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`,
        [...params, query.pageSize, offset],
      );
      return { items: rows.map(row => this.present(row)), total: Number(count.total), page: query.page, pageSize: query.pageSize };
    });
  }

  async find(tx: EntityManager, resource: CatalogResource, id: string, lock = false) {
    const { name, columns } = tables[resource];
    if (resource === CatalogResource.Trips) {
      const [row] = await tx.query(`SELECT ${this.tripSelection(columns)} FROM ${name} t ${tripLocationJoins} WHERE t.id=?${lock ? ' FOR UPDATE' : ''}`, [id]);
      return row as CatalogRow | undefined;
    }
    if (resource === CatalogResource.Stops) {
      const [row] = await tx.query(`SELECT ${this.stopSelection(columns)} FROM ${name} p JOIN shuttle_locations stop_location ON stop_location.id=p.location_id WHERE p.id=?${lock ? ' FOR UPDATE' : ''}`, [id]);
      return row as CatalogRow | undefined;
    }
    const standard = resource === CatalogResource.Airports ? " AND type='airport'" : resource === CatalogResource.Cities ? " AND type='city'" : '';
    const [row] = await tx.query(
      `SELECT ${columns} FROM ${name} WHERE id=?${standard}${lock ? ' FOR UPDATE' : ''}`, [id],
    );
    return row as CatalogRow | undefined;
  }

  async write(tx: EntityManager, resource: CatalogResource, values: CatalogRow, id?: string): Promise<string> {
    const { name } = tables[resource];
    // All column keys are constructed by the service, never from request keys.
    const columns = Object.keys(values);
    if (id) {
      await tx.query(`UPDATE ${name} SET ${columns.map(column => '`' + column + '`' + '=?').join(',')} WHERE id=?`, [...Object.values(values), id]);
      return id;
    }
    const result = await tx.query(
      `INSERT INTO ${name} (${columns.map(column => '`' + column + '`').join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
      Object.values(values),
    );
    return String(result.insertId);
  }

  private stopSelection(columns: string) {
    return [
      ...columns.split(',').map(column => 'p.' + column),
      ...['latitude', 'longitude'].map(column =>
        `CASE WHEN p.google_coordinates_expires_at <= UTC_TIMESTAMP(3) THEN NULL ELSE p.${column} END AS ${column}`),
      'stop_location.type AS point_type',
    ].join(',');
  }

  private tripSelection(columns: string) {
    const derived = Object.entries(tripLocationProjection).map(([name, expression]) => `${expression} AS ${name}`);
    const remaining = `GREATEST(0,(SELECT v.passenger_capacity FROM shuttle_vehicles v WHERE v.id=t.vehicle_id)-COALESCE((SELECT SUM(b.passenger_total) FROM shuttle_bookings b WHERE b.trip_id=t.id AND b.status IN ('pending_payment','pending_confirmation','confirmed')),0)) AS remaining_seats`;
    return [...columns.split(',').map(column => 't.' + column), remaining, ...derived].join(',');
  }

  present(row: CatalogRow) {
    const result: CatalogRow = { ...row };
    delete result.google_coordinates_expires_at;
    for (const [key, value] of Object.entries(result)) {
      if (value != null && (key === 'id' || key.endsWith('_id'))) result[key] = String(value);
      if (key === 'remaining_seats') result[key] = value == null ? null : Number(value);
      if (key === 'latitude' || key === 'longitude') result[key] = value == null ? null : Number(value);
      if (key === 'booking_count') result[key] = Number(value);
      if (key === 'active' || key === 'is_default') result[key] = Number(value) === 1;
    }
    if (typeof result.fare === 'string') {
      const [whole, fraction = ''] = result.fare.split('.');
      result.fare_cents = Number(whole) * 100 + (whole.startsWith('-') ? -1 : 1) * Number(fraction.padEnd(2, '0'));
      delete result.fare;
    }
    return result;
  }
}
