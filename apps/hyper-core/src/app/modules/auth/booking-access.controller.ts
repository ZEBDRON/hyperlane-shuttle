import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { AuthenticatedRequest, SessionGuard } from '../../shared/http/security';

const from = 'FROM shuttle_bookings b LEFT JOIN shuttle_trips t ON t.id=b.trip_id';
const fields = 'b.id,b.booking_number AS bookingNumber,b.service_mode AS serviceMode,CAST(t.airport_id AS CHAR) AS airportId,CAST(t.city_id AS CHAR) AS cityId,t.direction,t.from_type,t.from_location_id,t.to_type,t.to_location_id,CAST(b.trip_id AS CHAR) AS tripId,b.status,b.passenger_total AS passengerTotal,t.trip_date AS tripDate,t.departure_time AS departureTime';

@Injectable()
export class BookingAccess {
  constructor(private readonly db: DataSource) {}

  private scope(user: AccountProfile): [string, string[]] {
    switch (user.role) {
      case 'super_admin':
      case 'airport_admin':
      case 'dispatcher':
      case 'read_only':
        return ['1=1', []];
      case 'driver':
        return ['t.driver_id=?', [user.id]];
      case 'customer':
      case 'hotel':
      case 'corporate':
        return ['b.user_id=?', [user.id]];
      default:
        return ['1=0', []];
    }
  }

  async list(user: AccountProfile, query: PaginationDto) {
    const [condition, params] = this.scope(user);
    const offset = (query.page - 1) * query.pageSize;
    if (!Number.isSafeInteger(offset)) throw new BadRequestException('Page is out of range');
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query(`SELECT COUNT(*) AS total ${from} WHERE ${condition}`, params);
      const rows = await tx.query(`SELECT ${fields}${user.role === 'driver' ? '' : ',b.payment_status AS paymentStatus'} ${from} WHERE ${condition} ORDER BY b.id DESC LIMIT ? OFFSET ?`,
        [...params, query.pageSize, offset]);
      return { items: rows.map(row => ({ ...row, id: String(row.id) })), page: query.page, pageSize: query.pageSize, total: Number(count.total) };
    });
  }

  async dashboard(user: AccountProfile) {
    const [condition, params] = this.scope(user);
    const rows = await this.db.query(`SELECT b.status, COUNT(*) AS count ${from} WHERE ${condition}
      GROUP BY b.status ORDER BY b.status`, params);
    return { statuses: rows.map(row => ({ status: row.status, count: Number(row.count) })) };
  }

  async detail(user: AccountProfile, id: string) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new NotFoundException('Booking not found');
    const [condition, params] = this.scope(user);
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [extended] = await tx.query(`SELECT COUNT(*) AS columns_found FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='shuttle_bookings' AND COLUMN_NAME='hyper_core_revision')
          OR (TABLE_NAME='shuttle_private_charter_bookings' AND COLUMN_NAME='booking_id'))`);
      const hasRevision = Number(extended.columns_found) === 2;
      const charterJoin = hasRevision
        ? '(c.booking_id=b.id OR (c.booking_id IS NULL AND c.booking_number=b.booking_number))'
        : 'c.booking_number=b.booking_number';
      const [booking] = await tx.query(`SELECT ${fields},
        ${hasRevision ? 'b.hyper_core_revision' : '0'} AS revision,
        b.passenger_adult AS adults,b.passenger_child AS children,b.passenger_infant AS infants,
        b.pickup_point_id AS pickupPointId,b.dropoff_point_id AS dropoffPointId,
        CAST(pa.id AS CHAR) AS pickupAddressId,CAST(da.id AS CHAR) AS dropoffAddressId,
        COALESCE(pa.address_line1,pp.name) AS pickupName,COALESCE(da.address_line1,dp.name) AS dropoffName,
        IF(pa.id IS NULL,pp.address,CONCAT_WS(', ',pa.address_line1,pa.city,pa.province,NULLIF(pa.postal_code,''))) AS pickupAddress,
        IF(da.id IS NULL,dp.address,CONCAT_WS(', ',da.address_line1,da.city,da.province,NULLIF(da.postal_code,''))) AS dropoffAddress,
        c.trip_datetime AS charterDeparture,c.airport_id AS charterAirportId,c.city_id AS charterCityId,c.direction AS charterDirection,
        c.pickup_address AS charterPickup,c.dropoff_address AS charterDropoff
        ${user.role === 'driver' ? '' : ',b.booker_name AS bookerName,b.booker_email AS bookerEmail,b.booker_phone AS bookerPhone,b.customer_notes AS notes,b.total_amount AS totalAmount,b.subtotal_amount AS subtotalAmount,b.discount_amount AS discountAmount,b.promo_code AS promoCode,b.payment_status AS paymentStatus'}
        ${from}
        LEFT JOIN shuttle_pickup_points pp ON pp.id=b.pickup_point_id
        LEFT JOIN shuttle_pickup_points dp ON dp.id=b.dropoff_point_id
        LEFT JOIN shuttle_user_addresses pa ON pa.id=COALESCE(b.pickup_address_id,pp.user_address_id) AND pa.user_id=b.user_id
        LEFT JOIN shuttle_user_addresses da ON da.id=COALESCE(b.dropoff_address_id,dp.user_address_id) AND da.user_id=b.user_id
        LEFT JOIN shuttle_private_charter_bookings c ON ${charterJoin}
        WHERE (b.id=? OR b.booking_number=?) AND ${condition} ORDER BY b.id=? DESC LIMIT 1`,
      [/^[1-9]\d{0,9}$/.test(id) ? id : null,id,...params,/^[1-9]\d{0,9}$/.test(id) ? id : null]);
      if (!booking) throw new NotFoundException('Booking not found');
      const passengers = await tx.query(`SELECT id,full_name AS fullName,checkin_status AS checkInStatus
        FROM shuttle_booking_passengers WHERE booking_id=? ORDER BY id`, [id]);
      for (const key of ['id','pickupPointId','dropoffPointId','charterAirportId','charterCityId']) {
        if (booking[key] != null) booking[key] = String(booking[key]);
      }
      if (booking.pickupAddressId) booking.pickupPointId = null;
      if (booking.dropoffAddressId) booking.dropoffPointId = null;
      return { ...booking, passengers: passengers.map(row => ({ ...row, id: String(row.id) })) };
    });
  }
}

@Controller('bookings')
@UseGuards(SessionGuard)
export class BookingAccessController {
  constructor(private readonly bookings: BookingAccess) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: PaginationDto) {
    return this.bookings.list(request.principal, query);
  }

  @Get('dashboard')
  dashboard(@Req() request: AuthenticatedRequest) {
    return this.bookings.dashboard(request.principal);
  }

  @Get(':id')
  detail(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.bookings.detail(request.principal, id);
  }
}
