import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CatalogQuery } from './catalog.dto';

export enum CatalogResource {
  Locations = 'locations',
  Airports = 'airports',
  Cities = 'cities',
  Stops = 'stops',
  Vehicles = 'vehicles',
  Trips = 'trips',
}

const tables: Record<CatalogResource, { name: string; columns: string }> = {
  locations: { name: 'shuttle_locations', columns: 'id,type,name,airport_id,active' },
  airports: { name: 'shuttle_locations', columns: 'id,type,name,airport_id,active' },
  cities: { name: 'shuttle_locations', columns: 'id,type,name,airport_id,active' },
  stops: { name: 'shuttle_pickup_points', columns: 'id,location_id,point_type,airport_id,city_id,name,address,is_default,active' },
  vehicles: { name: 'shuttle_vehicles', columns: 'id,unit_number,plate_number,make_model,colour,passenger_capacity,description,active' },
  trips: {
    name: 'shuttle_trips',
    columns: 'id,airport_id,city_id,direction,from_type,from_location_id,to_type,to_location_id,trip_date,departure_time,seat_capacity,driver_id,vehicle_id,fare,booking_cutoff_minutes,status,active',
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
    if (resource === CatalogResource.Stops) where.push('user_address_id IS NULL');
    if (publicRead) where.push('active=1');
    if (resource === CatalogResource.Trips) {
      if (query.airport_id) { where.push('airport_id=?'); params.push(query.airport_id); }
      if (query.city_id) { where.push('city_id=?'); params.push(query.city_id); }
      if (query.direction) { where.push('direction=?'); params.push(query.direction); }
      if (query.trip_date) { where.push('trip_date=?'); params.push(query.trip_date); }
      if (publicRead) {
        where.push("status IN ('scheduled','open') AND departure_time IS NOT NULL");
        const clock = Object.fromEntries(vancouverClock.formatToParts(new Date()).map(part => [part.type, part.value]));
        where.push('(trip_date > ? OR (trip_date = ? AND departure_time >= ?))');
        const today = `${clock.year}-${clock.month}-${clock.day}`;
        params.push(today, today, `${clock.hour}:${clock.minute}:${clock.second}`);
        where.push("EXISTS (SELECT 1 FROM shuttle_locations a WHERE a.type='airport' AND a.id=shuttle_trips.airport_id AND a.active=1)");
        where.push("EXISTS (SELECT 1 FROM shuttle_locations c WHERE c.type='city' AND c.id=shuttle_trips.city_id AND c.active=1)");
      }
    }
    const filter = where.join(' AND ');
    const order = resource === CatalogResource.Trips ? 'trip_date,departure_time,id' : 'id';
    // Keep staff assignments out of the public schedule.
    const selection = publicRead && resource === CatalogResource.Trips
      ? 'id,airport_id,city_id,direction,from_type,from_location_id,to_type,to_location_id,trip_date,departure_time,fare,status,active'
      : columns;
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query(`SELECT COUNT(*) AS total FROM ${name} WHERE ${filter}`, params);
      const rows: CatalogRow[] = await tx.query(
        `SELECT ${selection} FROM ${name} WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`,
        [...params, query.pageSize, offset],
      );
      return { items: rows.map(row => this.present(row)), total: Number(count.total), page: query.page, pageSize: query.pageSize };
    });
  }

  async find(tx: EntityManager, resource: CatalogResource, id: string, lock = false) {
    const { name, columns } = tables[resource];
    const standard = resource === CatalogResource.Stops ? ' AND user_address_id IS NULL' :
      resource === CatalogResource.Airports ? " AND type='airport'" : resource === CatalogResource.Cities ? " AND type='city'" : '';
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

  present(row: CatalogRow) {
    const result: CatalogRow = { ...row };
    for (const [key, value] of Object.entries(result)) {
      if (value != null && (key === 'id' || key.endsWith('_id'))) result[key] = String(value);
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
