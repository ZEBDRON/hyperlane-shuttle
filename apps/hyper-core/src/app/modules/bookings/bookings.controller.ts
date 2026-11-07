import { Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { AuthenticatedRequest, SessionGuard } from '../../shared/http/security';
import {
  AmendCharterInput, AttendanceInput, CreateBookingInput, EditBookingInput, EditTravellerInput,
  QuoteInput, RescheduleInput, StatusInput, TravellerInput, bookingId,
} from './booking.dto';
import { BookingsService } from './bookings.service';

@Controller('bookings')
@UseGuards(SessionGuard)
export class BookingWriteController {
  constructor(private readonly bookings: BookingsService) {}

  @Post('quote')
  @HttpCode(200)
  quote(@Req() request: AuthenticatedRequest, @Body() input: QuoteInput) {
    return this.bookings.quote(request.principal, input);
  }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Headers('idempotency-key') key: string, @Body() input: CreateBookingInput) {
    return this.bookings.create(request.principal, key, input);
  }

  @Patch(':id')
  edit(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: EditBookingInput) {
    return this.bookings.edit(request.principal, id, input);
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  reschedule(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: RescheduleInput) {
    return this.bookings.reschedule(request.principal, id, input);
  }

  @Patch(':id/status')
  status(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: StatusInput) {
    return this.bookings.status(request.principal, id, input);
  }

  @Patch(':id/charter')
  charter(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: AmendCharterInput) {
    return this.bookings.amendCharter(request.principal, id, input);
  }
}

@Controller('passengers')
@UseGuards(SessionGuard)
export class PassengerWriteController {
  constructor(private readonly bookings: BookingsService) {}

  @Patch(':id')
  edit(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: EditTravellerInput) {
    return this.bookings.editTraveller(request.principal, id, input);
  }

  @Post(':id/check-in')
  @HttpCode(200)
  attendance(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: AttendanceInput) {
    return this.bookings.attendance(request.principal, id, input);
  }
}

@Controller('saved-passengers')
@UseGuards(SessionGuard)
export class SavedPassengersController {
  constructor(private readonly db: DataSource, private readonly bookings: BookingsService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest, @Query() query: PaginationDto) {
    const params = [request.principal.id];
    const offset = (query.page - 1) * query.pageSize;
    if (!Number.isSafeInteger(offset)) throw new NotFoundException('Page not found');
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query('SELECT COUNT(*) AS total FROM shuttle_saved_passengers WHERE user_id=?', params);
      const rows = await tx.query(`SELECT id,full_name AS fullName,phone,notes FROM shuttle_saved_passengers
        WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, query.pageSize, offset]);
      return { items: rows.map(row => ({ ...row, id: String(row.id) })), page: query.page, pageSize: query.pageSize, total: Number(count.total) };
    });
  }

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() input: TravellerInput) {
    this.bookings.requireWrites();
    const row = await this.db.query('INSERT INTO shuttle_saved_passengers (user_id,full_name,phone,notes) VALUES (?,?,?,?)',
      [request.principal.id,input.fullName,input.phone ?? null,input.notes ?? null]);
    return { id: String(row.insertId) };
  }

  @Patch(':id')
  async update(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: TravellerInput) {
    this.bookings.requireWrites();
    if (!bookingId.test(id)) throw new NotFoundException('Saved passenger not found');
    const row = await this.db.query('UPDATE shuttle_saved_passengers SET full_name=?,phone=?,notes=? WHERE id=? AND user_id=?',
      [input.fullName,input.phone ?? null,input.notes ?? null,id,request.principal.id]);
    if (!row.affectedRows) throw new NotFoundException('Saved passenger not found');
    return { id };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    this.bookings.requireWrites();
    if (!bookingId.test(id)) throw new NotFoundException('Saved passenger not found');
    const row = await this.db.query('DELETE FROM shuttle_saved_passengers WHERE id=? AND user_id=?', [id, request.principal.id]);
    if (!row.affectedRows) throw new NotFoundException('Saved passenger not found');
  }
}
