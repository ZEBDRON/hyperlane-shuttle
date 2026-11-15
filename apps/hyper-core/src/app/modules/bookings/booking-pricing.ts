import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AddressInput, QuoteInput, StopChoice } from './booking.dto';

const serviceClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
export const localNow = (minutes = 0) => serviceClock.format(new Date(Date.now() + minutes * 60000));
const cityKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
export const holdsSeats = (status: string) => ['pending_payment', 'pending_confirmation', 'confirmed'].includes(status);
export const usesPromo = (status: string) => status !== 'cancelled' && status !== 'rejected';
export const money = (cents: number) => (cents / 100).toFixed(2);
export const cents = (amount: string | number) => Math.round(Number(amount) * 100);

interface TripLocations {
  id: number; active: number; from_type: string; from_location_id: number; to_type: string; to_location_id: number;
}
export interface Trip extends TripLocations {
  trip_date: string; departure_time: string; booking_cutoff_minutes: number;
  status: string; fare: string; seat_capacity: number | null; vehicle_active: number | null;
}
interface Promo {
  id: number; code: string; active: number; expires_at: string | null; code_type: string;
  discount_type: string; usage_limit: number | null; value: string;
}

@Injectable()
export class BookingPricing {
  async quote(tx: EntityManager, input: QuoteInput, accountType: string, lock = false) {
    const total = input.adults + input.children + input.infants;
    if (total > 100) throw new BadRequestException('Maximum 100 travellers');
    if (input.serviceMode !== 'shuttle') throw new BadRequestException('Only scheduled shuttle bookings are available');
    if (!input.tripId || !input.pickup || !input.dropoff) throw new BadRequestException('Choose a trip and two shuttle stops');
    const trip = await this.trip(tx, input.tripId, lock);
    await this.requireSeats(tx, trip, total);
    const customFee = await this.stop(tx, trip, 'from', input.pickup) + await this.stop(tx, trip, 'to', input.dropoff);
    const subtotal = cents(trip.fare) * total + customFee;
    if (subtotal < 0 || subtotal > 9523809522) throw new ConflictException('Fare exceeds supported limits');
    const promo = input.promoCode ? await this.promo(tx, input.promoCode, lock) : null;
    let discount = 0;
    if (input.promoCode) {
      this.requirePromo(promo, accountType);
      const used = await this.promoUsage(tx, promo.code);
      if (promo.usage_limit !== null && used >= promo.usage_limit) throw new ConflictException('Promotion is fully used');
      const value = cents(promo.value);
      if (value < 0 || (promo.discount_type === 'percent' && value > 10000)) throw new BadRequestException('Promotion value is invalid');
      switch (promo.discount_type) {
        case 'free': discount = subtotal; break;
        case 'amount': discount = value; break;
        case 'percent': discount = Math.floor((subtotal * value + 5000) / 10000); break;
        default: throw new BadRequestException('Promotion type is invalid');
      }
      discount = Math.min(discount, subtotal);
    }
    const net = subtotal - discount;
    const gst = Math.floor((net * 5 + 50) / 100);
    return { subtotalCents: subtotal, customFeeCents: customFee, discountCents: discount, gstCents: gst,
      totalCents: net + gst, passengerTotal: total, promoCode: discount > 0 ? promo.code : null };
  }

  async requireKioskTrip(tx: EntityManager, tripId: string | undefined) {
    const [row] = await tx.query(`SELECT t.id FROM shuttle_trips t
      JOIN shuttle_locations a ON a.type='airport' AND a.id=t.from_location_id AND t.from_type='airport'
      JOIN shuttle_locations c ON c.type='city' AND c.id=t.to_location_id AND t.to_type='city'
      WHERE t.id=? AND a.active=1 AND c.airport_id=a.id
        AND c.active=1 AND LOWER(TRIM(c.name)) IN ('kitimat','prince rupert')`, [tripId ?? null]);
    if (!row) throw new BadRequestException('Trip is unavailable at this kiosk');
  }

  async lockTrips(tx: EntityManager, ...ids: (number | string | null)[]) {
    for (const id of [...new Set(ids.filter(value => value != null).map(Number))].sort((a, b) => a - b)) {
      await tx.query('SELECT id FROM shuttle_trips WHERE id=? FOR UPDATE', [id]);
    }
  }

  async trip(tx: EntityManager, id: string | number, lock = false): Promise<Trip> {
    const [trip] = await tx.query(`SELECT t.id,t.trip_date,t.departure_time,t.booking_cutoff_minutes,t.status,t.fare,
      (t.active=1 AND a.active=1 AND c.active=1) AS active,t.from_type,t.from_location_id,t.to_type,t.to_location_id,
      LEAST(t.seat_capacity,v.passenger_capacity) AS seat_capacity,v.active AS vehicle_active FROM shuttle_trips t JOIN shuttle_locations a ON a.type='airport' AND a.id=t.airport_id JOIN shuttle_locations c ON c.type='city' AND c.id=t.city_id
      LEFT JOIN shuttle_vehicles v ON v.id=t.vehicle_id WHERE t.id=?` + (lock ? ' FOR UPDATE' : ''), [id]);
    if (!trip) throw new BadRequestException('Trip not found');
    return trip;
  }

  async requireSeats(tx: EntityManager, trip: Trip, total: number, exclude: number | null = null) {
    if (!trip.active || !['open','scheduled'].includes(trip.status) || !trip.vehicle_active ||
      !(trip.seat_capacity > 0) || !trip.departure_time || trip.booking_cutoff_minutes < 0 ||
      `${trip.trip_date} ${trip.departure_time}` <= localNow(trip.booking_cutoff_minutes)) throw new ConflictException('Trip is not accepting bookings');
    const [row] = await tx.query(`SELECT COALESCE(SUM(passenger_total),0) AS reserved FROM shuttle_bookings
      WHERE trip_id=? AND status IN ('pending_payment','pending_confirmation','confirmed') AND (? IS NULL OR id<>?)`,
    [trip.id, exclude, exclude]);
    if (Number(row.reserved) + total > trip.seat_capacity) throw new ConflictException('Insufficient seats');
  }

  async stop(tx: EntityManager, trip: TripLocations, side: 'from' | 'to', choice: StopChoice) {
    if (!!choice.pointId === !!choice.address) throw new BadRequestException('Choose one standard stop or one custom address');
    const type = side === 'from' ? trip.from_type : trip.to_type;
    const id = side === 'from' ? trip.from_location_id : trip.to_location_id;
    if (choice.pointId) {
      const [point] = await tx.query(`SELECT id FROM shuttle_pickup_points
        WHERE id=? AND active=1 AND user_address_id IS NULL AND point_type=? AND ${type === 'airport' ? 'airport_id' : 'city_id'}=?`,
      [choice.pointId, type, id]);
      if (!point) throw new BadRequestException('Stop does not match the selected trip endpoint');
      return 0;
    }
    if (type !== 'city' || trip.from_type === trip.to_type) throw new BadRequestException('Custom addresses are available on the city side of airport trips');
    const city = await this.city(tx, id);
    if (city !== cityKey(choice.address.city) || !['kitimat','prince rupert'].includes(city)) {
      throw new BadRequestException('Custom address must match the selected BC city');
    }
    return city === 'kitimat' ? 1000 : 2000;
  }

  async snapshot(tx: EntityManager, ownerId: string, recipient: string, address?: AddressInput): Promise<string | null> {
    if (!address) return null;
    await tx.query(`INSERT INTO shuttle_user_addresses (user_id,recipient_name,address_line1,city,province,postal_code,country,google_place_id,latitude,longitude)
      VALUES (?,?,?,?,'BC',?,'CA',?,?,?)`, [ownerId, recipient, address.addressLine1, address.city, address.postalCode?.toUpperCase() ?? '',
      address.placeId ?? null, address.latitude ?? null, address.longitude ?? null]);
    const [row] = await tx.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
    return row.id;
  }

  async promo(tx: EntityManager, code: string, lock: boolean): Promise<Promo | undefined> {
    const [row] = await tx.query('SELECT id,code,active,expires_at,code_type,discount_type,usage_limit,value FROM shuttle_promo_codes WHERE code=?' + (lock ? ' FOR UPDATE' : ''), [code.toUpperCase()]);
    return row;
  }

  requirePromo(promo: Promo | undefined, accountType: string) {
    if (!promo?.active || (promo.expires_at && promo.expires_at < localNow().slice(0,10)) ||
        (promo.code_type === 'hotel_discount' && accountType !== 'hotel') ||
        (promo.code_type === 'corporate_discount' && accountType !== 'corporate')) {
      throw new BadRequestException('Promotion is unavailable');
    }
  }

  async promoUsage(tx: EntityManager, code: string) {
    const [row] = await tx.query(`SELECT COUNT(*) AS used FROM shuttle_bookings
      WHERE promo_code=? AND discount_amount>0 AND status NOT IN ('cancelled','rejected')`, [code]);
    return Number(row.used);
  }

  async reconcilePromo(tx: EntityManager, promo: Promo) {
    await tx.query('UPDATE shuttle_promo_codes SET used_count=? WHERE id=?', [await this.promoUsage(tx, promo.code), promo.id]);
  }

  requireCharterTime(value: string) {
    const date = value.slice(0, 10);
    const parsed = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date ||
        value.replace('T',' ') + ':00' <= localNow()) throw new BadRequestException('Choose a valid future Vancouver charter departure');
  }

  private async city(tx: EntityManager, id: number) {
    const [city] = await tx.query('SELECT name FROM shuttle_locations WHERE type=\'city\' AND id=? AND active=1', [id]);
    return city ? cityKey(city.name) : '';
  }
}
