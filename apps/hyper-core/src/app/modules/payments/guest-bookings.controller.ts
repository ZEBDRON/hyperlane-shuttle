import { BadRequestException, Body, Controller, Headers, HttpCode, HttpException, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Request } from 'express';
import { DataSource } from 'typeorm';
import { CreateBookingInput, QuoteInput, bookingId } from '../bookings/booking.dto';
import { BookingsService } from '../bookings/bookings.service';
import { PaymentsService } from './payments.service';

// Global origin/session CSRF validation also applies to every POST in this controller.
@Controller('guest/bookings')
export class GuestBookingsController {
  constructor(private readonly db: DataSource, private readonly bookings: BookingsService, private readonly payments: PaymentsService) {}

  @Post('quote')
  @HttpCode(200)
  async quote(@Req() req: Request, @Body() input: QuoteInput) {
    await this.limit(req, 'quote', 120);
    return this.bookings.quoteGuest(input);
  }

  @Post()
  async create(@Req() req: Request, @Headers('idempotency-key') key: string, @Body() input: CreateBookingInput) {
    await this.limit(req, 'create', 30);
    if (!req.sessionID || !req.session?.csrfToken) throw new BadRequestException('Browser session is required');
    const scope = createHash('sha256').update(req.sessionID).digest('hex');
    const result = await this.bookings.createGuest(scope, key, input);
    // Grant access only to the newly created booking, never its owner's account or older bookings.
    req.session.guestBookingIds = [...new Set([...(req.session.guestBookingIds ?? []), result.id])].slice(-20);
    await new Promise<void>((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
    return result;
  }

  @Post(':id/checkout')
  @HttpCode(200)
  async checkout(@Req() req: Request, @Param('id') id: string) {
    this.requireBooking(req, id);
    await this.limit(req, 'checkout', 120);
    return this.payments.checkout(id, 'public', true);
  }

  @Post(':id/checkout/reconcile')
  @HttpCode(200)
  async reconcile(@Req() req: Request, @Param('id') id: string) {
    this.requireBooking(req, id);
    await this.limit(req, 'checkout', 120);
    return this.payments.checkout(id, 'public', false);
  }

  private requireBooking(req: Request, id: string) {
    if (!bookingId.test(id) || !req.session?.guestBookingIds?.includes(id)) throw new NotFoundException('Booking not found');
  }

  private async limit(req: Request, action: string, max: number) {
    const hash = createHash('sha256').update('guest-booking:' + action + ':' + (req.ip ?? '')).digest();
    const allowed = await this.db.transaction(async tx => {
      await tx.query(`INSERT INTO hyper_core_auth_limits VALUES (?,1,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)
        ON DUPLICATE KEY UPDATE attempts=IF(expires_at<=UTC_TIMESTAMP(3),1,LEAST(attempts+1,1000)),
        expires_at=IF(expires_at<=UTC_TIMESTAMP(3),VALUES(expires_at),expires_at)`, [hash]);
      const [row] = await tx.query('SELECT attempts FROM hyper_core_auth_limits WHERE scope_hash=?', [hash]);
      return Number(row.attempts) <= max;
    });
    if (!allowed) throw new HttpException('Too many checkout requests. Try again later', 429);
  }
}
