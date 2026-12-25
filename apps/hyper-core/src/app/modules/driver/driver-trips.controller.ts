import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { addDriverServiceDays, DRIVER_HISTORY_DAYS, driverServiceDate, type DriverNavigation, type DriverMapLocation, type DriverManifest, type DriverPassenger, type DriverTrip, type Page } from '@hyperlane-shuttle/api-contracts';
import { IsDateString, IsOptional, Matches } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { tripLocationJoins } from '../catalog/trip-location-projection';
import { PassengerStatus } from '../bookings/booking-passenger.entity';

export class DriverScheduleQuery extends PaginationDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) date?: string;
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
  constructor(private readonly db: DataSource, private readonly config: ConfigService) {}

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

  @Get(':tripId/navigation')
  navigation(@Req() req: AuthenticatedRequest, @Param('tripId') id: string): Promise<DriverNavigation> {
    return this.db.transaction('REPEATABLE READ', async tx => {
      // Resolve assignment before loading any passenger/booking location data.
      const trip = await this.findTrip(tx, req.principal.id, id);
      const selection = (side: 'pickup' | 'dropoff') => {
        const address = side + '_address', point = side + '_point';
        const fullAddress = `CONCAT_WS(', ',${address}.address_line1,${address}.city,${address}.province,${address}.postal_code)`;
        return [
          `CASE WHEN b.${side}_address_id IS NOT NULL THEN ${address}.address_line1 ELSE ${point}.name END AS ${side}_name`,
          `CASE WHEN b.${side}_address_id IS NOT NULL THEN ${fullAddress} ELSE ${point}.street_address END AS ${side}_address`,
          `CASE WHEN b.${side}_address_id IS NULL THEN ${point}.id END AS ${side}_point_id`,
          `CASE WHEN b.${side}_address_id IS NULL THEN ${side}_location.type END AS ${side}_location_type`,
          `CASE WHEN b.${side}_address_id IS NULL THEN ${point}.meeting_instructions END AS ${side}_instructions`,
          `CASE WHEN b.${side}_address_id IS NOT NULL THEN ${address}.google_place_id ELSE ${point}.google_place_id END AS ${side}_google_place_id`,
          ...['latitude', 'longitude'].map(column =>
            `CASE WHEN b.${side}_address_id IS NOT NULL THEN ${address}.${column}
              WHEN ${point}.google_coordinates_expires_at <= UTC_TIMESTAMP(3) THEN NULL
              ELSE ${point}.${column} END AS ${side}_${column}`),
        ].join(',');
      };
      const rows = await tx.query(`SELECT CAST(b.id AS CHAR) AS bookingId,b.booking_number AS bookingNumber,
        b.passenger_total AS passengerTotal,b.hyper_core_revision AS revision,
        ${selection('pickup')},${selection('dropoff')}
        FROM shuttle_bookings b
        LEFT JOIN shuttle_pickup_points pickup_point ON pickup_point.id=b.pickup_point_id
        LEFT JOIN shuttle_pickup_points dropoff_point ON dropoff_point.id=b.dropoff_point_id
        LEFT JOIN shuttle_locations pickup_location ON pickup_location.id=pickup_point.location_id
        LEFT JOIN shuttle_locations dropoff_location ON dropoff_location.id=dropoff_point.location_id
        LEFT JOIN shuttle_user_addresses pickup_address ON pickup_address.id=b.pickup_address_id AND pickup_address.user_id=b.user_id
        LEFT JOIN shuttle_user_addresses dropoff_address ON dropoff_address.id=b.dropoff_address_id AND dropoff_address.user_id=b.user_id
        WHERE b.trip_id=? AND b.status='confirmed' ORDER BY b.id`, [trip.id]);
      const passengersByBooking = new Map<string, DriverPassenger[]>();
      if (rows.length) {
        const callingEnabled = !!this.config.get('driverVoice') && req.principal.phoneVerified;
        const passengers = await tx.query(`SELECT CAST(p.id AS CHAR) AS id,CAST(p.booking_id AS CHAR) AS bookingId,
          p.full_name AS name,NULLIF(TRIM(p.phone),'') AS phone,
          p.checkin_status AS status,
          EXISTS (SELECT 1 FROM hyper_core_booking_audit a WHERE a.booking_id=b.id AND a.actor_id=?
            AND a.action='driver_call_requested' AND JSON_VALUE(a.details,'$.passengerId')=CAST(p.id AS CHAR)
            AND JSON_VALUE(a.details,'$.tripId')=CAST(b.trip_id AS CHAR)) AS callAttempted
          FROM shuttle_booking_passengers p JOIN shuttle_bookings b ON b.id=p.booking_id
          WHERE b.trip_id=? AND b.status='confirmed' ORDER BY p.id`, [req.principal.id, trip.id]);
        for (const { bookingId, id, name, phone, status, callAttempted } of passengers) {
          if (!passengersByBooking.has(bookingId)) passengersByBooking.set(bookingId, []);
          const droppedOff = status === PassengerStatus.DroppedOff;
          passengersByBooking.get(bookingId)!.push({ id, name, phone,
            status: droppedOff || status === PassengerStatus.Boarded ? 'checked_in' : status,
            canCall: callingEnabled && status === PassengerStatus.Pending && !!phone,
            callAttempted: Number(callAttempted) === 1, droppedOff });
        }
      }
      const location = (row: Record<string, unknown>, side: string): DriverMapLocation | null => {
        if (!row[side + '_name']) return null;
        const pointId = row[side + '_point_id'];
        const address = row[side + '_address'] ? String(row[side + '_address']) : null;
        const placeId = row[side + '_google_place_id'] ? String(row[side + '_google_place_id']) : null;
        const latitude = row[side + '_latitude'] == null ? null : Number(row[side + '_latitude']);
        const longitude = row[side + '_longitude'] == null ? null : Number(row[side + '_longitude']);
        const key = pointId ? 'point:' + pointId
          : JSON.stringify(['address', address?.trim().toLowerCase().replace(/\s+/g, ' '), placeId, latitude, longitude]);
        return {
          key, name: String(row[side + '_name']), address, placeId, latitude, longitude,
          isAirport: row[side + '_location_type'] === 'airport',
          meetingInstructions: row[side + '_instructions'] ? String(row[side + '_instructions']) : null,
        };
      };
      return { trip, bookings: rows.map(row => ({ bookingId: String(row.bookingId), bookingNumber: row.bookingNumber,
        passengerTotal: Number(row.passengerTotal), revision: Number(row.revision), passengers: passengersByBooking.get(String(row.bookingId)) ?? [],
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
