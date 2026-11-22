import {
  BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Post, Query, Req, UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Request } from 'express';
import { DataSource } from 'typeorm';
import { Configuration } from '../../shared/configuration/configuration';
import { KioskCheckoutInput, QuoteInput } from '../bookings/booking.dto';
import { BookingPricing, cents, localNow } from '../bookings/booking-pricing';
import { BookingsService } from '../bookings/bookings.service';
import { PaymentsService } from './payments.service';

const destinations = `FROM shuttle_trips t JOIN shuttle_locations a ON a.type='airport' AND a.id=t.from_location_id
  JOIN shuttle_locations c ON c.type='city' AND c.id=t.to_location_id
  WHERE a.active=1 AND c.active=1
  AND t.status='open' AND (t.vehicle_id IS NULL OR EXISTS (SELECT 1 FROM shuttle_vehicles v WHERE v.id=t.vehicle_id AND v.active=1))
  AND COALESCE(t.estimated_departure_at,TIMESTAMP(t.trip_date,t.departure_time))>?
  AND LOWER(TRIM(c.name)) IN ('kitimat','prince rupert')`;

@Controller('kiosk')
export class KioskController {
  private readonly settings: Configuration['kiosk'];
  private readonly secret: string;

  constructor(private readonly db: DataSource, config: ConfigService, private readonly bookings: BookingsService,
    private readonly pricing: BookingPricing, private readonly payments: PaymentsService) {
    this.settings = config.getOrThrow<Configuration['kiosk']>('kiosk');
    this.secret = config.getOrThrow<Configuration['session']>('session').secret;
  }

  @Get('bootstrap')
  async bootstrap(@Req() req: Request, @Headers('x-kiosk-key') key: string) {
    this.requireEnabled();
    if (!this.active(req)) {
      const expected = Buffer.from(this.settings.accessKey);
      const supplied = Buffer.from(typeof key === 'string' ? key : '');
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new UnauthorizedException('Kiosk enrollment required');
      await this.rotate(req);
    }
    return { csrfToken: req.session.csrfToken, idleSeconds: Math.max(0, Math.ceil((req.session.kioskActiveAt + this.settings.idleMs - Date.now()) / 1000)) };
  }

  @Get('catalog')
  async catalog(@Req() req: Request) {
    this.requireActive(req);
    const rows = await this.db.query(`SELECT DISTINCT a.id AS fromLocationId,a.name AS airport,c.id AS toLocationId,c.name AS city ${destinations} ORDER BY c.id`, [localNow()]);
    const points = await this.db.query(`SELECT DISTINCT p.id,p.name,p.location_id AS locationId,stop_location.type AS pointType,p.is_default AS isDefault
      FROM shuttle_pickup_points p JOIN shuttle_locations stop_location ON stop_location.id=p.location_id JOIN (SELECT DISTINCT a.id AS from_location_id,c.id AS to_location_id ${destinations}) ends
      ON (stop_location.type='airport' AND p.location_id=ends.from_location_id) OR (stop_location.type='city' AND p.location_id=ends.to_location_id)
      WHERE p.active=1 ORDER BY isDefault DESC,p.name,p.id`, [localNow()]);
    const stringify = (row: Record<string, unknown>) => {
      for (const name of ['id','fromLocationId','toLocationId','locationId']) if (row[name] != null) row[name] = String(row[name]);
      return row;
    };
    return { destinations: rows.map(stringify), stops: points.map(stringify) };
  }

  @Get('schedule')
  async schedule(@Req() req: Request, @Query('date') date: string) {
    this.requireActive(req);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new BadRequestException('Date must be YYYY-MM-DD');
    const parsed = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date) {
      throw new BadRequestException('Date must be a valid calendar date');
    }
    const items = await this.db.query(`SELECT t.id,t.from_location_id AS fromLocationId,t.to_location_id AS toLocationId,t.trip_date AS date,t.departure_time AS departureTime,t.estimated_departure_at AS estimatedDepartureAt,t.fare,
      GREATEST(0,LEAST(t.seat_capacity,COALESCE(v.passenger_capacity,t.seat_capacity))-COALESCE((SELECT SUM(b.passenger_total) FROM shuttle_bookings b
        WHERE b.trip_id=t.id AND b.status IN ('pending_payment','pending_confirmation','confirmed')),0)) AS remaining
      FROM shuttle_trips t LEFT JOIN shuttle_vehicles v ON v.id=t.vehicle_id
      JOIN shuttle_locations a ON a.type='airport' AND a.id=t.from_location_id AND a.active=1 JOIN shuttle_locations c ON c.type='city' AND c.id=t.to_location_id AND c.active=1
      WHERE t.status='open' AND (t.vehicle_id IS NULL OR v.active=1) AND t.trip_date=?
      AND LOWER(TRIM(c.name)) IN ('kitimat','prince rupert')
      AND COALESCE(t.estimated_departure_at,TIMESTAMP(t.trip_date,t.departure_time))>?
      ORDER BY t.departure_time,t.id LIMIT 200`, [date, localNow()]);
    return { items: items.map(({ fare, ...row }) => ({ ...row, id: String(row.id), fromLocationId: String(row.fromLocationId), toLocationId: String(row.toLocationId),
      remaining: Number(row.remaining), fareCents: cents(fare) })) };
  }

  @Post('quote')
  @HttpCode(200)
  quote(@Req() req: Request, @Body() input: QuoteInput) {
    this.requireActive(req);
    if (input.serviceMode !== 'shuttle' || input.promoCode || input.pickup?.address) throw new BadRequestException('Invalid kiosk selection');
    return this.db.transaction('REPEATABLE READ', async tx => {
      await this.pricing.requireKioskTrip(tx, input.tripId);
      return this.pricing.quote(tx, input, 'individual');
    });
  }

  @Post('checkout')
  async checkout(@Req() req: Request, @Headers('idempotency-key') key: string, @Body() input: KioskCheckoutInput) {
    this.requireActive(req);
    const result = await this.bookings.createKiosk(this.hash(req), key, input);
    return this.payments.checkout(result.id, 'kiosk', true);
  }

  @Post('resume')
  @HttpCode(200)
  async resume(@Req() req: Request) {
    this.requireActive(req);
    const [row] = await this.db.query(`SELECT booking_id FROM hyper_core_kiosk_checkout
      WHERE session_hash=? AND expires_at>UTC_TIMESTAMP(3)`, [this.hash(req)]);
    if (!row?.booking_id) throw new NotFoundException('No checkout on this kiosk session');
    return this.payments.checkout(String(row.booking_id), 'kiosk', true);
  }

  @Post('reset')
  @HttpCode(200)
  async reset(@Req() req: Request) {
    this.requireActive(req);
    await this.rotate(req);
    return { csrfToken: req.session.csrfToken };
  }

  private requireEnabled() {
    if (!this.settings.enabled) throw new NotFoundException();
  }

  private active(req: Request) {
    return req.session.kioskActiveAt && Date.now() - req.session.kioskActiveAt < this.settings.idleMs;
  }

  private requireActive(req: Request) {
    this.requireEnabled();
    if (!this.active(req)) throw new UnauthorizedException('Kiosk session expired');
  }

  private async rotate(req: Request) {
    await new Promise<void>((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.kioskActiveAt = Date.now();
    req.session.csrfToken = randomBytes(32).toString('hex');
    await new Promise<void>((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
  }

  private hash(req: Request) {
    return createHmac('sha256', this.secret).update('kiosk:' + req.sessionID).digest();
  }
}

