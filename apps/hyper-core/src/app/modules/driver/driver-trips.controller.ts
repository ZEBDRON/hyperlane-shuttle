import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { addDriverServiceDays, DRIVER_HISTORY_DAYS, driverServiceDate, type DriverNavigation, type DriverMapLocation, type DriverManifest, type DriverTrip, type Page } from '@hyperlane-shuttle/api-contracts';
import { IsDateString, IsOptional, Matches } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { tripLocationJoins } from '../catalog/trip-location-projection';

export class DriverScheduleQuery extends PaginationDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) date?: string;
}

export class DriverDepartureInput {
  @Matches(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
  @IsDateString({ strict: true })
  estimatedDepartureAt!: string;
}

const assigned = `FROM shuttle_trips t ${tripLocationJoins}
  LEFT JOIN shuttle_vehicles v ON v.id=t.vehicle_id
  WHERE t.driver_id=? AND t.status<>'draft'`;
const fields = `CAST(t.id AS CHAR) AS id,trip_from.name AS fromName,trip_to.name AS toName,
  t.trip_date AS tripDate,t.departure_time AS departureTime,t.estimated_departure_at AS estimatedDepartureAt,
  t.status,v.unit_number AS vehicleUnit,v.plate_number AS vehiclePlate,v.passenger_capacity AS vehicleCapacity,
  (SELECT COALESCE(SUM(b.passenger_total),0) FROM shuttle_bookings b
    WHERE b.trip_id=t.id AND b.status='confirmed') AS confirmedPassengers`;

@Controller('driver/trips')
@UseGuards(SessionGuard, RolesGuard)
@Roles('driver')
export class DriverTripsController {
  constructor(private readonly db: DataSource) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query() { date, page, pageSize }: DriverScheduleQuery): Promise<Page<DriverTrip>> {
    const today = driverServiceDate();
    if (date && date < addDriverServiceDays(today, -DRIVER_HISTORY_DAYS)) {
      throw new BadRequestException(`Driver schedule is available for the last ${DRIVER_HISTORY_DAYS} days`);
    }
    const params = [req.principal.id, date ?? today];
    const from = `${assigned} AND t.trip_date=?`;
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query(`SELECT COUNT(*) AS total ${from}`, params);
      const trips: DriverTrip[] = await tx.query(`SELECT ${fields} ${from}
        ORDER BY t.trip_date,t.departure_time,t.id LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
      return { items: trips.map(trip => this.present(trip)), total: Number(count.total), page, pageSize };
    });
  }

  @Get(':tripId')
  detail(@Req() req: AuthenticatedRequest, @Param('tripId') id: string): Promise<DriverTrip> {
    return this.findTrip(this.db.manager, req.principal.id, id);
  }

  @Patch(':tripId/estimated-departure')
  updateDeparture(@Req() req: AuthenticatedRequest, @Param('tripId') id: string, @Body() input: DriverDepartureInput) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new NotFoundException('Trip not found');
    return this.db.transaction(async tx => {
      const driver = req.principal.id;
      const oldest = addDriverServiceDays(driverServiceDate(), -DRIVER_HISTORY_DAYS);
      const [trip] = await tx.query(
        "SELECT trip_date,departure_time,status FROM shuttle_trips WHERE id=? AND driver_id=? AND status<>'draft' AND trip_date>=? FOR UPDATE",
        [id, driver, oldest],
      );
      if (!trip) throw new NotFoundException('Trip not found');
      if (trip.status !== 'open' || !trip.departure_time) {
        throw new ConflictException('Only open trips with a scheduled departure can be updated');
      }
      const estimatedDepartureAt = input.estimatedDepartureAt.replace('T', ' ') + ':00';
      if (estimatedDepartureAt <= `${trip.trip_date} ${trip.departure_time}`) {
        throw new BadRequestException('Estimated departure must be later than the scheduled departure');
      }
      await tx.query('UPDATE shuttle_trips SET estimated_departure_at=? WHERE id=? AND driver_id=?', [estimatedDepartureAt, id, driver]);
      return { estimatedDepartureAt };
    });
  }

  @Get(':tripId/navigation')
  navigation(@Req() req: AuthenticatedRequest, @Param('tripId') id: string): Promise<DriverNavigation> {
    return this.db.transaction('REPEATABLE READ', async tx => {
      // Resolve assignment before loading any passenger/booking location data.
      const trip = await this.findTrip(tx, req.principal.id, id);
      const selection = (side: 'pickup' | 'dropoff') => {
        const address = side + '_address', point = side + '_point';
        return [
          `CASE WHEN b.${side}_address_id IS NOT NULL THEN CONCAT_WS(', ',${address}.address_line1,${address}.city,${address}.province,${address}.postal_code) ELSE ${point}.name END AS ${side}_name`,
          ...['google_place_id', 'latitude', 'longitude'].map(column =>
            `CASE WHEN b.${side}_address_id IS NOT NULL THEN ${address}.${column} ELSE ${point}.${column} END AS ${side}_${column}`),
        ].join(',');
      };
      const rows = await tx.query(`SELECT CAST(b.id AS CHAR) AS bookingId,b.booking_number AS bookingNumber,
        ${selection('pickup')},${selection('dropoff')}
        FROM shuttle_bookings b
        LEFT JOIN shuttle_pickup_points pickup_point ON pickup_point.id=b.pickup_point_id
        LEFT JOIN shuttle_pickup_points dropoff_point ON dropoff_point.id=b.dropoff_point_id
        LEFT JOIN shuttle_user_addresses pickup_address ON pickup_address.id=b.pickup_address_id
        LEFT JOIN shuttle_user_addresses dropoff_address ON dropoff_address.id=b.dropoff_address_id
        WHERE b.trip_id=? AND b.status='confirmed' ORDER BY b.id`, [trip.id]);
      const location = (row: Record<string, unknown>, side: string): DriverMapLocation | null => {
        if (!row[side + '_name']) return null;
        return {
          name: String(row[side + '_name']),
          placeId: row[side + '_google_place_id'] ? String(row[side + '_google_place_id']) : null,
          latitude: row[side + '_latitude'] == null ? null : Number(row[side + '_latitude']),
          longitude: row[side + '_longitude'] == null ? null : Number(row[side + '_longitude']),
        };
      };
      return { trip, bookings: rows.map(row => ({ bookingId: String(row.bookingId), bookingNumber: row.bookingNumber,
        pickup: location(row, 'pickup'), dropoff: location(row, 'dropoff') })) };
    });
  }

  @Get(':tripId/manifest')
  manifest(@Req() req: AuthenticatedRequest, @Param('tripId') id: string): Promise<DriverManifest> {
    return this.db.transaction('REPEATABLE READ', async tx => {
      const trip = await this.findTrip(tx, req.principal.id, id);
      const bookings: DriverManifest['bookings'] = await tx.query(
        `SELECT booking_number AS bookingNumber,passenger_total AS passengerTotal
        FROM shuttle_bookings WHERE trip_id=? AND status='confirmed' ORDER BY id`, [trip.id],
      );
      return { trip, bookings };
    });
  }

  private async findTrip(tx: EntityManager, driverId: string, id: string): Promise<DriverTrip> {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new NotFoundException('Trip not found');
    const oldest = addDriverServiceDays(driverServiceDate(), -DRIVER_HISTORY_DAYS);
    const [trip]: DriverTrip[] = await tx.query(`SELECT ${fields} ${assigned} AND t.id=? AND t.trip_date>=?`, [driverId, id, oldest]);
    if (!trip) throw new NotFoundException('Trip not found');
    return this.present(trip);
  }

  private present(trip: DriverTrip): DriverTrip {
    return { ...trip, confirmedPassengers: Number(trip.confirmedPassengers) };
  }
}
