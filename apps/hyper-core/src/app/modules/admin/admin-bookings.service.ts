import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { AdminBookingsQuery } from './admin.dto';

// A migrated charter has a unique booking_id. The fallback keeps older PHP-created
// rows readable without duplicating bookings or mixing charter and shuttle dates.
const charterJoin = `LEFT JOIN shuttle_private_charter_bookings c ON c.id=(
  SELECT pc.id FROM shuttle_private_charter_bookings pc
  WHERE pc.booking_id=b.id OR (pc.booking_id IS NULL AND pc.booking_number=b.booking_number)
  ORDER BY pc.booking_id IS NOT NULL DESC, pc.id DESC LIMIT 1)`;
const isCharter = "b.service_mode='private_charter'";
const airportId = `CASE WHEN ${isCharter} THEN c.airport_id ELSE t.airport_id END`;
const cityId = `CASE WHEN ${isCharter} THEN c.city_id ELSE t.city_id END`;
const direction = `CASE WHEN ${isCharter} THEN c.direction ELSE t.direction END`;
const tripDate = `CASE WHEN ${isCharter} THEN DATE(c.trip_datetime) ELSE t.trip_date END`;
const departure = `CASE WHEN ${isCharter} THEN TIME(c.trip_datetime) ELSE t.departure_time END`;
const joins = `FROM shuttle_bookings b
  LEFT JOIN shuttle_trips t ON t.id=b.trip_id
  ${charterJoin}
  LEFT JOIN shuttle_locations a ON a.type='airport' AND a.id=${airportId}
  LEFT JOIN shuttle_locations city ON city.type='city' AND city.id=${cityId}`;
const fields = `CAST(b.id AS CHAR) AS id,b.booking_number AS bookingNumber,
  b.booker_name AS bookerName,b.booker_email AS bookerEmail,b.booker_phone AS bookerPhone,
  b.service_mode AS serviceMode,b.status,b.payment_status AS paymentStatus,
  b.passenger_total AS passengerTotal,CAST(b.trip_id AS CHAR) AS tripId,
  CAST(${airportId} AS CHAR) AS airportId,CAST(${cityId} AS CHAR) AS cityId,${direction} AS direction,
  DATE_FORMAT(${tripDate},'%Y-%m-%d') AS tripDate,
  TIME_FORMAT(${departure},'%H:%i:%s') AS departureTime,
  b.hyper_core_revision AS revision`;

export function bookingFilter(query: AdminBookingsQuery) {
  const conditions: string[] = ['1=1'];
  const params: string[] = [];
  if (query.date) { conditions.push(`${tripDate}=?`); params.push(query.date); }
  if (query.serviceMode) { conditions.push('b.service_mode=?'); params.push(query.serviceMode); }
  if (query.status) { conditions.push('b.status=?'); params.push(query.status); }
  if (query.cityId) { conditions.push(`${cityId}=?`); params.push(query.cityId); }
  if (query.q) {
    // LOCATE treats %, _ and quotes as literal text. All values remain bound parameters.
    conditions.push("LOCATE(LOWER(?),LOWER(CONCAT_WS(' ',b.booking_number,b.booker_name,b.booker_email,a.name,city.name)))>0");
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
