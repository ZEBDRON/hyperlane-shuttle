import { Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { DriverTrip, Page } from '@hyperlane-shuttle/api-contracts';
import { DataSource } from 'typeorm';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { tripLocationJoins } from '../catalog/trip-location-projection';

const serviceDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Vancouver' });
const assigned = `FROM shuttle_trips t ${tripLocationJoins}
  LEFT JOIN shuttle_vehicles v ON v.id=t.vehicle_id
  WHERE t.driver_id=? AND t.status<>'draft'`;
const fields = `CAST(t.id AS CHAR) AS id,trip_from.name AS fromName,trip_to.name AS toName,
  t.trip_date AS tripDate,t.departure_time AS departureTime,t.estimated_departure_at AS estimatedDepartureAt,
  t.status,v.unit_number AS vehicleUnit,v.plate_number AS vehiclePlate,
  (SELECT COALESCE(SUM(b.passenger_total),0) FROM shuttle_bookings b
    WHERE b.trip_id=t.id AND b.status='confirmed') AS confirmedPassengers`;

@Controller('driver/trips')
@UseGuards(SessionGuard, RolesGuard)
@Roles('driver')
export class DriverTripsController {
  constructor(private readonly db: DataSource) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query() { page, pageSize }: PaginationDto): Promise<Page<DriverTrip>> {
    const params = [req.principal.id, serviceDate.format(new Date())];
    const from = `${assigned} AND t.trip_date>=?`;
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query(`SELECT COUNT(*) AS total ${from}`, params);
      const trips: DriverTrip[] = await tx.query(`SELECT ${fields} ${from}
        ORDER BY t.trip_date,t.departure_time,t.id LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
      return { items: trips.map(trip => this.present(trip)), total: Number(count.total), page, pageSize };
    });
  }

  @Get(':tripId')
  async detail(@Req() req: AuthenticatedRequest, @Param('tripId') id: string): Promise<DriverTrip> {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new NotFoundException('Trip not found');
    const [trip]: DriverTrip[] = await this.db.query(`SELECT ${fields} ${assigned} AND t.id=?`, [req.principal.id, id]);
    if (!trip) throw new NotFoundException('Trip not found');
    return this.present(trip);
  }

  private present(trip: DriverTrip): DriverTrip {
    return { ...trip, confirmedPassengers: Number(trip.confirmedPassengers) };
  }
}
