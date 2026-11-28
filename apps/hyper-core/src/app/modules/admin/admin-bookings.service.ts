import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { tripLocationJoins, tripLocationProjection as locations } from '../catalog/trip-location-projection';
import type { EntityManager } from 'typeorm';
import { AdminBookingsQuery } from './admin.dto';

const cityId = locations.city_id;
const direction = locations.direction;
const tripDate = 't.trip_date';
const departure = 't.departure_time';
const joins = `FROM shuttle_bookings b
  JOIN shuttle_trips t ON t.id=b.trip_id
  ${tripLocationJoins}`;
const fields = `CAST(b.id AS CHAR) AS id,b.booking_number AS bookingNumber,
  b.booker_name AS bookerName,b.booker_email AS bookerEmail,b.booker_phone AS bookerPhone,
  'shuttle' AS serviceMode,b.status,b.payment_status AS paymentStatus,
  b.passenger_total AS passengerTotal,CAST(b.trip_id AS CHAR) AS tripId,
  CAST(t.from_location_id AS CHAR) AS from_location_id,CAST(t.to_location_id AS CHAR) AS to_location_id,trip_from.type AS from_type,trip_to.type AS to_type,CAST(${cityId} AS CHAR) AS cityId,${direction} AS direction,
  DATE_FORMAT(${tripDate},'%Y-%m-%d') AS tripDate,
  TIME_FORMAT(${departure},'%H:%i:%s') AS departureTime,
  b.hyper_core_revision AS revision`;

export function bookingFilter(query: AdminBookingsQuery) {
  const conditions: string[] = ['1=1'];
  const params: string[] = [];
  if (query.date) { conditions.push(`${tripDate}=?`); params.push(query.date); }
  if (query.status) { conditions.push('b.status=?'); params.push(query.status); }
  if (query.cityId) { conditions.push(`${cityId}=?`); params.push(query.cityId); }
  if (query.tripId) { conditions.push('b.trip_id=?'); params.push(query.tripId); }
  if (query.q) {
    // LOCATE treats %, _ and quotes as literal text. All values remain bound parameters.
    conditions.push("LOCATE(LOWER(?),LOWER(CONCAT_WS(' ',b.booking_number,b.booker_name,b.booker_email,trip_from.name,trip_to.name)))>0");
    params.push(query.q);
  }
  return { where: conditions.join(' AND '), params };
}

@Injectable()
export class AdminBookingsService {
  constructor(private readonly db: DataSource) {}

  async list(query: AdminBookingsQuery) {
    const offset = (query.page - 1) * query.pageSize;
    if (!Number.isSafeInteger(offset)) throw new BadRequestException('Page is out of range');
    return this.db.transaction('REPEATABLE READ', async tx => {
      const { where, params } = bookingFilter(query);
      const [count] = await tx.query(`SELECT COUNT(*) AS total ${joins} WHERE ${where}`, params);
      const rows = await tx.query(`SELECT ${fields} ${joins} WHERE ${where}
        ORDER BY ${tripDate} IS NULL,${tripDate},${departure},b.id LIMIT ? OFFSET ?`,
      [...params, query.pageSize, offset]);
      return { items: rows.map(row => this.present(row)), total: Number(count.total), page: query.page, pageSize: query.pageSize };
    });
  }

  async overview(tx: EntityManager, query: AdminBookingsQuery, serviceDate: string) {
    const { where, params } = bookingFilter(query);
    const statuses = await tx.query(`SELECT b.status,COUNT(*) AS count ${joins}
      WHERE ${where} GROUP BY b.status ORDER BY b.status`, params);
    const today = bookingFilter({ ...query, date: serviceDate });
    const [passengers] = await tx.query(`SELECT COALESCE(SUM(b.passenger_total),0) AS count ${joins}
      WHERE ${today.where} AND b.status IN ('pending_confirmation','confirmed','completed')`, today.params);
    const upcoming = await tx.query(`SELECT ${fields} ${joins} WHERE ${where}
      AND ${tripDate}>=? AND b.status NOT IN ('rejected','cancelled','no_show')
      ORDER BY ${tripDate},${departure},b.id LIMIT 6`, [...params, serviceDate]);
    return {
      statuses: statuses.map(row => ({ status: row.status, count: Number(row.count) })),
      passengers: Number(passengers.count), upcomingBookings: upcoming.map(row => this.present(row)),
    };
  }

  private present(row: Record<string, unknown>) {
    return { ...row, id: String(row.id), passengerTotal: Number(row.passengerTotal), revision: Number(row.revision) };
  }
}
