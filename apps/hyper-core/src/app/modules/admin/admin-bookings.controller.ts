import { Body, Controller, Get, NotFoundException, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { BookingAccess } from '../auth/booking-access.controller';
import { StatusInput } from '../bookings/booking.dto';
import { BookingsService } from '../bookings/bookings.service';
import { AdminBookingsQuery } from './admin.dto';
import { AdminBookingsService } from './admin-bookings.service';
import { ADMIN_ROLES, ADMIN_WRITE_ROLES } from './admin.roles';

@Controller('admin/bookings')
@UseGuards(SessionGuard, RolesGuard)
@Roles(...ADMIN_ROLES)
export class AdminBookingsController {
  constructor(private readonly queries: AdminBookingsService, private readonly access: BookingAccess, private readonly commands: BookingsService) {}

  @Get()
  list(@Query() query: AdminBookingsQuery) {
    return this.queries.list(query);
  }

  @Get(':id')
  async detail(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new NotFoundException('Booking not found');
    const booking = await this.access.detail(request.principal, id);
    if (booking.serviceMode !== 'private_charter') return booking;
    return {
      ...booking, airportId: booking.charterAirportId, cityId: booking.charterCityId, direction: booking.charterDirection,
      tripDate: booking.charterDeparture?.slice(0, 10) ?? null,
      departureTime: booking.charterDeparture?.slice(11, 19) ?? null,
      pickupName: booking.charterPickup, dropoffName: booking.charterDropoff,
    };
  }

  @Patch(':id/status')
  @Roles(...ADMIN_WRITE_ROLES)
  status(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: StatusInput) {
    // Reuse payment checks, capacity locks, transitions, audit entries and notifications.
    return this.commands.status(request.principal, id, input);
  }
}
