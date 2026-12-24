import { ACCOUNT_SOURCE } from '../auth/account-store';
import { writeTransaction } from '../../shared/database/transaction-retry';
import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AccountProfile, BookingStatus } from '@hyperlane-shuttle/api-contracts';
import { enqueue, idempotent } from '../../shared/database/commands';
import { assertTransition } from '../../shared/database/transitions';
import {
  AttendanceInput, BookerInput, CancelBookingInput, CreateBookingInput, EditBookingInput, EditTravellerInput,
  PassengerTransportInput, QuoteInput, RescheduleInput, StatusInput, bookingId,
} from './booking.dto';
import { BookingPricing, cents, holdsSeats, localNow, money, usesPromo } from './booking-pricing';
import { PassengerStatus } from './booking-passenger.entity';
import { CustomerEmailPolicy } from '../../shared/email/customer-email-policy';
import type { Configuration } from '../../shared/configuration/configuration';

const dispatchRoles = ['super_admin','airport_admin','dispatcher'];
function passengerPhone(value?: string): string | null {
  if (!value?.trim()) return null;
  const phone = parsePhoneNumberFromString(value.trim(), { defaultCountry: 'CA', extract: false });
  if (!phone?.isValid()) throw new BadRequestException('Enter a valid passenger phone number with country code');
  return String(phone.number);
}
interface Booking {
  id: number; user_id: number; account_type: string; trip_id: number | null;
  passenger_total: number; status: BookingStatus; payment_status: string; payment_method: string;
  stripe_session_id: string | null; stripe_payment_intent: string | null;
  pickup_address_id: string | null; dropoff_address_id: string | null;
  pickup_point_id: number | null; dropoff_point_id: number | null;
  booker_name: string; promo_code: string | null; discount_amount: string; hyper_core_revision: number;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}

const bookerColumns = (booker: BookerInput) => [
  booker.name, booker.email, booker.phone, booker.notes ?? null,
];

@Injectable()
export class BookingsService {
  private readonly emailPolicy: CustomerEmailPolicy;
  constructor(private readonly db: DataSource, private readonly config: ConfigService, private readonly pricing: BookingPricing) {
    this.emailPolicy = new CustomerEmailPolicy(config.get?.('appEnv'));
  }

  private async checkedInput<T extends { booker: BookerInput; travellers?: { fullName: string; phone?: string; email?: string }[] }>(input: T): Promise<T> {
    const email = await this.emailPolicy.validate(input.booker.email);
    const travellers: typeof input.travellers = input.travellers ? [] : undefined;
    for (const [index, traveller] of (input.travellers ?? []).entries()) {
      if (index > 0 && !passengerPhone(traveller.phone)) throw new BadRequestException('Phone number is required for every additional passenger');
      travellers!.push({ ...traveller, ...(traveller.email ? { email: await this.emailPolicy.validate(traveller.email) } : {}) });
    }
    return { ...input, booker: { ...input.booker, email }, ...(travellers ? { travellers } : {}) };
  }

  quote(actor: AccountProfile, input: QuoteInput) {
    return this.db.transaction('REPEATABLE READ', tx => this.pricing.quote(tx, input, actor.accountType));
  }

  create(actor: AccountProfile, key: string, input: CreateBookingInput) {
    const staff = dispatchRoles.includes(actor.role);
    if (!staff && !['customer','hotel','corporate'].includes(actor.role)) throw new ForbiddenException();
    if (input.ownerId && input.ownerId !== actor.id && !staff) throw new ForbiddenException();
    if (!staff && !['card', 'free'].includes(input.paymentMethod)) {
      throw new ForbiddenException('Only online card payments are accepted');
    }
    const ownerId = input.ownerId ?? actor.id;
    return this.checkedInput(input).then(input => writeTransaction(this.db, tx => idempotent(tx, actor.id + ':booking-create', key ?? '',
      JSON.stringify(canonical(input)), () => this.reserve(tx, ownerId, actor.id, input, 'public'))));
  }

  quoteGuest(input: QuoteInput) {
    return this.db.transaction('REPEATABLE READ', tx => this.pricing.quote(tx, input, 'individual'));
  }

  createGuest(sessionScope: string, key: string, input: CreateBookingInput) {
    if (input.ownerId || !['card', 'free'].includes(input.paymentMethod)) throw new BadRequestException('Invalid guest booking');
    const phone = parsePhoneNumberFromString(input.booker.phone, { defaultCountry: 'CA', extract: false });
    if (!phone?.isValid()) throw new BadRequestException('Enter a valid international phone number');
    const normalized = { ...input, booker: { ...input.booker, name: input.booker.name.trim(), email: input.booker.email.trim().toLowerCase(), phone: String(phone.number) } };
    return this.checkedInput(normalized).then(normalized => writeTransaction(this.db, tx => idempotent(tx, sessionScope + ':guest-booking', key ?? '', JSON.stringify(canonical(normalized)), async () => {
      const ownerId = await this.guestCustomer(tx, normalized.booker);
      return this.reserve(tx, ownerId, null, normalized, 'public');
    })));
  }

  private async guestCustomer(tx: EntityManager, booker: BookerInput): Promise<string> {
    // Share the registration phone lock so concurrent sign-up/guest requests cannot duplicate an account.
    const lock = createHmac('sha256', this.config.getOrThrow<{ secret: string }>('session').secret)
      .update(JSON.stringify(['register-phone', booker.phone])).digest();
    await tx.query(`INSERT INTO hyper_core_auth_limits VALUES (?,0,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)
      ON DUPLICATE KEY UPDATE expires_at=VALUES(expires_at)`, [lock]);
    await tx.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES (?,'user') ON DUPLICATE KEY UPDATE id=id", [booker.email]);
    const [identity] = await tx.query('SELECT id,account_kind FROM shuttle_account_identities WHERE email=? FOR UPDATE', [booker.email]);
    const conflict = () => new ConflictException('These contact details cannot be used for guest checkout. Check your email and phone number, or sign in to your existing account.');
    if (!identity || identity.account_kind !== 'user') throw conflict();
    const digits = booker.phone.slice(1), local = /^1\d{10}$/.test(digits) ? digits.slice(1) : digits;
    const contacts = await tx.query('SELECT id FROM shuttle_users WHERE phone_lookup IN (?,?) LIMIT 2 FOR UPDATE', [digits, local]);
    const [driver] = await tx.query("SELECT id FROM shuttle_drivers WHERE REGEXP_REPLACE(COALESCE(NULLIF(TRIM(phone),''),alt_phone,''),'[^0-9]','') IN (?,?) LIMIT 1", [digits, local]);
    const [existing] = await tx.query('SELECT id,role,is_active,phone_lookup FROM shuttle_users WHERE id=? FOR UPDATE', [identity.id]);
    if (driver || contacts.length > 1) throw conflict();
    if (existing) {
      if (existing.role !== 'customer' || Number(existing.is_active) !== 1 || ![digits, local].includes(existing.phone_lookup) || contacts.some(row => String(row.id) !== String(existing.id))) throw conflict();
      // Booking a trip never updates or verifies an existing account's identity/contact details.
      return String(existing.id);
    }
    if (contacts.length) throw conflict();
    await tx.query(`INSERT INTO shuttle_users (id,role,full_name,email,phone,password_hash)
      VALUES (?,'customer',?,?,?,'!guest-unset')`, [identity.id, booker.name, booker.email, booker.phone]);
    return String(identity.id);
  }

  createKiosk(sessionHash: Buffer, key: string, input: CreateBookingInput) {
    if (input.serviceMode !== 'shuttle' || input.ownerId || input.promoCode || input.paymentMethod === 'invoice' ||
        input.quotedTotalCents == null || input.pickup?.address) throw new BadRequestException('Invalid kiosk booking');
    if (!['card', 'free'].includes(input.paymentMethod)) {
      throw new ForbiddenException('Only online card payments are accepted');
    }
    return this.checkedInput(input).then(input => writeTransaction(this.db, async tx => {
      await tx.query(`INSERT INTO hyper_core_kiosk_checkout (session_hash,expires_at)
        VALUES (?,UTC_TIMESTAMP(3)+INTERVAL 2 HOUR) ON DUPLICATE KEY UPDATE session_hash=session_hash`, [sessionHash]);
      return idempotent(tx, sessionHash.toString('hex') + ':kiosk-booking', key ?? '', JSON.stringify(canonical(input)), async () => {
        const [device] = await tx.query('SELECT booking_id FROM hyper_core_kiosk_checkout WHERE session_hash=? FOR UPDATE', [sessionHash]);
        if (device.booking_id) throw new ConflictException('Resume the existing kiosk checkout or reset the device');
        await this.pricing.lockTrips(tx, input.tripId);
        await this.pricing.requireKioskTrip(tx, input.tripId);
        const email = input.booker.email.trim().toLowerCase();
        await tx.query("INSERT INTO shuttle_account_identities (email,account_kind) VALUES (?,'user') ON DUPLICATE KEY UPDATE id=id", [email]);
        const [identity] = await tx.query('SELECT id,account_kind FROM shuttle_account_identities WHERE email=? FOR UPDATE', [email]);
        if (!identity || identity.account_kind !== 'user') throw new ConflictException('This email belongs to a staff account');
        await tx.query(`INSERT INTO shuttle_users (id,role,full_name,email,phone,password_hash)
          VALUES (?,'customer',?,?,?,'!kiosk-unset') ON DUPLICATE KEY UPDATE id=id`, [identity.id, input.booker.name, email, input.booker.phone]);
        const [owner] = await tx.query('SELECT id FROM shuttle_users WHERE email=?', [email]);
        const result = await this.reserve(tx, String(owner.id), null, input, 'kiosk');
        await tx.query('UPDATE hyper_core_kiosk_checkout SET booking_id=? WHERE session_hash=?', [result.id, sessionHash]);
        return result;
      });
    }));
  }

  private async reserve(tx: EntityManager, ownerId: string, actorId: string | null, input: CreateBookingInput, channel: 'public' | 'kiosk') {
    const [owner] = await tx.query(`SELECT account_type,is_active FROM (${ACCOUNT_SOURCE}) owner WHERE id=?`, [ownerId]);
    if (!owner?.is_active) throw new BadRequestException('Booking account is unavailable');
    await this.pricing.lockTrips(tx, input.tripId);
    const quote = await this.pricing.quote(tx, input, owner.account_type, true);
    if (input.travellers.length !== quote.passengerTotal) throw new BadRequestException('Traveller details must match the passenger count');
    const travellers = input.travellers.map((traveller, index) => {
      const phone = passengerPhone(traveller.phone);
      if (index > 0 && !phone) throw new BadRequestException('Phone number is required for every additional passenger');
      return { fullName: traveller.fullName.trim(), phone, email: traveller.email?.trim().toLowerCase() || null };
    });
    if (input.paymentMethod === 'free' && quote.totalCents > 0) throw new BadRequestException('This booking requires payment');
    if (input.quotedTotalCents != null && input.quotedTotalCents !== quote.totalCents) {
      throw new ConflictException('Fare changed. Review the new quote');
    }
    const method = quote.totalCents === 0 ? 'free' : input.paymentMethod;
    if (method === 'card' && (!this.config.get('stripe.enabled') || input.quotedTotalCents == null ||
        quote.totalCents < 50 || quote.totalCents > 99999999)) throw new BadRequestException('Card checkout requires an eligible current quote');
    const status = method === 'card' ? 'pending_payment' : 'pending_confirmation';
    const bookingNumber = 'HC' + randomBytes(12).toString('hex').toUpperCase();
    const pickupAddress = await this.pricing.snapshot(tx, ownerId, input.booker.name, input.pickup?.address);
    const dropoffAddress = await this.pricing.snapshot(tx, ownerId, input.booker.name, input.dropoff?.address);
    const inserted = await tx.query(`INSERT INTO shuttle_bookings
      (booking_number,user_id,account_type,trip_id,pickup_point_id,dropoff_point_id,pickup_address_id,dropoff_address_id,
       passenger_total,booker_name,booker_email,booker_phone,customer_notes,
       child_safety_agreed,status,payment_method,payment_status,custom_location_fee,subtotal_amount,discount_amount,total_amount,promo_code)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [bookingNumber, ownerId, owner.account_type, input.tripId ?? null, input.pickup?.pointId ?? null,
      input.dropoff?.pointId ?? null, pickupAddress, dropoffAddress, quote.passengerTotal,
      ...bookerColumns(input.booker), Number(input.childSafetyAgreed), status, method, method === 'free' ? 'paid' : method === 'card' ? 'unpaid' : 'manual',
      money(quote.customFeeCents), money(quote.subtotalCents), money(quote.discountCents), money(quote.totalCents), quote.promoCode]);
    const id = String(inserted.insertId);
    for (const traveller of travellers) {
      await tx.query(`INSERT INTO shuttle_booking_passengers (booking_id,full_name,phone,email,checkin_status) VALUES (?,?,?,?,'${PassengerStatus.Pending}')`,
        [id, traveller.fullName, traveller.phone, traveller.email]);
    }
    const payment = await tx.query('INSERT INTO shuttle_payments (booking_id,method,amount,status,reference) VALUES (?,?,?,?,?)',
      [id, method, money(quote.totalCents), method === 'free' ? 'paid' : 'pending', bookingNumber]);
    if (quote.promoCode) await this.pricing.reconcilePromo(tx, await this.pricing.promo(tx, quote.promoCode, true));
    if (method === 'card') {
      await tx.query(`INSERT INTO hyper_core_card_attempts (payment_id,booking_id,token,channel,expires_at)
        VALUES (?,?,?,?,?)`, [payment.insertId, id, randomBytes(24).toString('hex'), channel, Math.floor(Date.now() / 1000) + 3600]);
    }
    if (method !== 'card' && this.config.get<boolean>('notifications.enabled')) {
      await enqueue(tx, 'booking-notice', `booking-created:${id}`, { bookingId: id, status });
    }
    await this.audit(tx, id, actorId, 'create', { serviceMode: input.serviceMode, passengerTotal: quote.passengerTotal, channel });
    return { id, bookingNumber, totalCents: quote.totalCents, revision: 0, status, paymentMethod: method };
  }

  edit(actor: AccountProfile, id: string, input: EditBookingInput) {
    return this.checkedInput(input).then(input => this.mutate(actor, id, input.revision, async (tx, booking) => {
      await this.requireEditable(tx, booking);
      await tx.query(`UPDATE shuttle_bookings SET booker_name=?,booker_email=?,booker_phone=?,customer_notes=?
        WHERE id=?`, [...bookerColumns(input.booker), id]);
      await this.audit(tx, id, actor.id, 'edit_contact', {});
    }));
  }

  cancellationSnapshot(actor: AccountProfile, id: string, input: CancelBookingInput) {
    return writeTransaction(this.db, tx => this.cancellationBooking(tx, actor, id, input.revision));
  }

  cancel(actor: AccountProfile, id: string, input: CancelBookingInput, expiredSessions: readonly string[]) {
    return writeTransaction(this.db, async tx => {
      const booking = await this.cancellationBooking(tx, actor, id, input.revision);
      if (booking.status === 'cancelled') {
        return { id, status: 'cancelled', revision: booking.hyper_core_revision, refundReviewRequired: booking.payment_status === 'paid' };
      }
      const attempts = await tx.query(`SELECT a.session_id,a.creation_started,p.status
        FROM hyper_core_card_attempts a JOIN shuttle_payments p ON p.id=a.payment_id AND p.booking_id=a.booking_id AND p.method='card'
        WHERE a.booking_id=? FOR UPDATE`, [id]);
      if (booking.payment_method === 'card' && booking.status === 'pending_payment' && !attempts.length) {
        throw new ConflictException('This card booking needs operator reconciliation before cancellation.');
      }
      for (const attempt of attempts) {
        if (attempt.status === 'pending' && (attempt.session_id || attempt.creation_started) &&
            (!attempt.session_id || !expiredSessions.includes(attempt.session_id))) {
          throw new ConflictException('Card payment is being processed. Please try again shortly or contact dispatch.');
        }
      }
      if (booking.payment_method === 'card' && !['paid', 'refunded'].includes(booking.payment_status) &&
          (booking.stripe_payment_intent || (booking.stripe_session_id && !expiredSessions.includes(booking.stripe_session_id)))) {
        throw new ConflictException('Card payment needs reconciliation before cancellation. Please contact dispatch.');
      }
      const promo = booking.promo_code && cents(booking.discount_amount) > 0
        ? await this.pricing.promo(tx, booking.promo_code, true) : null;
      const reason = input.reason?.trim() || 'Cancelled by passenger';
      await tx.query(`UPDATE shuttle_bookings SET status='cancelled',cancellation_reason=?,
        payment_status=IF(payment_status='pending','unpaid',payment_status),hyper_core_revision=hyper_core_revision+1 WHERE id=?`, [reason, id]);
      await tx.query("UPDATE shuttle_payments SET status='failed' WHERE booking_id=? AND status='pending'", [id]);
      if (promo) await this.pricing.reconcilePromo(tx, promo);
      if (this.config.get<boolean>('notifications.enabled')) {
        await enqueue(tx, 'booking-notice', `booking-status:${id}:${booking.hyper_core_revision + 1}`, { bookingId: id, status: 'cancelled' });
      }
      await this.audit(tx, id, actor.id, 'cancel', { from: booking.status, reason });
      return { id, status: 'cancelled', revision: booking.hyper_core_revision + 1, refundReviewRequired: booking.payment_status === 'paid' };
    });
  }

  private async cancellationBooking(tx: EntityManager, actor: AccountProfile, id: string, revision: number): Promise<Booking> {
    if (!bookingId.test(id) || !['customer', 'hotel', 'corporate'].includes(actor.role)) throw new NotFoundException('Booking not found');
    const [booking]: Booking[] = await tx.query("SELECT * FROM shuttle_bookings WHERE id=? AND trip_id IS NOT NULL FOR UPDATE", [id]);
    if (!booking || String(booking.user_id) !== actor.id) throw new NotFoundException('Booking not found');
    if (booking.status === 'cancelled') return booking;
    if (booking.hyper_core_revision !== revision) throw new ConflictException('Booking changed. Reload it before cancelling');
    assertTransition('booking', booking.status, BookingStatus.Cancelled);
    await this.pricing.lockTrips(tx, booking.trip_id);
    await this.requireEditable(tx, booking);
    return booking;
  }

  reschedule(actor: AccountProfile, id: string, input: RescheduleInput) {
    return this.mutate(actor, id, input.revision, async (tx, booking) => {
      if (!booking.trip_id) throw new ConflictException('Booking has no scheduled trip');
      await this.pricing.lockTrips(tx, booking.trip_id, input.tripId);
      await this.requireEditable(tx, booking);
      const oldTrip = await this.pricing.trip(tx, booking.trip_id);
      const newTrip = await this.pricing.trip(tx, input.tripId, true);
      if (oldTrip.from_type !== newTrip.from_type || oldTrip.from_location_id !== newTrip.from_location_id ||
          oldTrip.to_type !== newTrip.to_type || oldTrip.to_location_id !== newTrip.to_location_id) {
        throw new ConflictException('Rescheduling must keep the same departure and destination');
      }
      await this.pricing.requireSeats(tx, newTrip, booking.passenger_total, booking.id);
      let pickupAddress = booking.pickup_address_id;
      let dropoffAddress = booking.dropoff_address_id;
      let pickupPoint = booking.pickup_point_id;
      let dropoffPoint = booking.dropoff_point_id;
      if (input.pickup) {
        if (!!pickupAddress !== !!input.pickup.address) throw new ConflictException('Pickup type must stay the same');
        await this.pricing.stop(tx, newTrip, 'from', input.pickup);
        pickupAddress = await this.pricing.snapshot(tx, String(booking.user_id), booking.booker_name, input.pickup.address);
        pickupPoint = input.pickup.pointId ? Number(input.pickup.pointId) : null;
      }
      if (input.dropoff) {
        if (!!dropoffAddress !== !!input.dropoff.address) throw new ConflictException('Drop-off type must stay the same');
        await this.pricing.stop(tx, newTrip, 'to', input.dropoff);
        dropoffAddress = await this.pricing.snapshot(tx, String(booking.user_id), booking.booker_name, input.dropoff.address);
        dropoffPoint = input.dropoff.pointId ? Number(input.dropoff.pointId) : null;
      }
      if (pickupAddress) pickupPoint = null;
      if (dropoffAddress) dropoffPoint = null;
      if (!pickupAddress) await this.pricing.stop(tx, newTrip, 'from', { pointId: pickupPoint ? String(pickupPoint) : undefined });
      if (!dropoffAddress) await this.pricing.stop(tx, newTrip, 'to', { pointId: dropoffPoint ? String(dropoffPoint) : undefined });
      const reminders = String(booking.trip_id) !== input.tripId ? ',reminder_24_sent=0,reminder_1_sent=0,reminder_2_sent=0' : '';
      await tx.query(`UPDATE shuttle_bookings SET trip_id=?,pickup_point_id=?,dropoff_point_id=?,pickup_address_id=?,
        dropoff_address_id=?${reminders} WHERE id=?`,
      [input.tripId,pickupPoint,dropoffPoint,pickupAddress,dropoffAddress,id]);
      await this.audit(tx, id, actor.id, 'reschedule', { fromTripId: booking.trip_id, toTripId: input.tripId });
    });
  }

  status(actor: AccountProfile, id: string, input: StatusInput) {
    this.requireDispatch(actor);
    return this.mutate(actor, id, input.revision, async (tx, booking) => {
      const next = input.status as BookingStatus;
      if (next === BookingStatus.Confirmed && booking.payment_method === 'card' && booking.payment_status !== 'paid') {
        throw new ConflictException('Card payment must be verified before confirmation');
      }
      if (booking.status === next) throw new ConflictException('Booking already has this status');
      const reactivation = ['rejected','cancelled'].includes(booking.status) && next === BookingStatus.PendingConfirmation;
      if (!reactivation) assertTransition('booking', booking.status, next);
      await this.pricing.lockTrips(tx, booking.trip_id);
      if (booking.payment_method === 'card' && booking.status === 'pending_payment' && !holdsSeats(next)) {
        throw new ConflictException('Verify Checkout expiry before releasing this reservation');
      }
      if ((booking.stripe_session_id || booking.stripe_payment_intent) &&
          (reactivation || !holdsSeats(next)) && booking.payment_status !== 'paid') {
        throw new ConflictException('Reconcile the card payment before changing this reservation');
      }
      if (reactivation) {
        if (booking.payment_status === 'refunded') throw new ConflictException('Refunded bookings cannot be reactivated');
        if (booking.trip_id) await this.pricing.requireSeats(tx, await this.pricing.trip(tx, booking.trip_id, true), booking.passenger_total, booking.id);
 else throw new ConflictException('Booking has no trip to reactivate');
      }
      const promo = booking.promo_code && cents(booking.discount_amount) > 0
        ? await this.pricing.promo(tx, booking.promo_code, true) : null;
      if (reactivation && booking.promo_code && cents(booking.discount_amount) > 0) {
        this.pricing.requirePromo(promo, booking.account_type);
        if (promo.usage_limit !== null && await this.pricing.promoUsage(tx, promo.code) >= promo.usage_limit) {
          throw new ConflictException('Promotion is fully used');
        }
      }
      await tx.query('UPDATE shuttle_bookings SET status=?,cancellation_reason=? WHERE id=?',
        [next, usesPromo(next) ? null : input.reason?.trim() || null, id]);
      if (promo) await this.pricing.reconcilePromo(tx, promo);
      if (this.config.get<boolean>('notifications.enabled')) {
        await enqueue(tx, 'booking-notice', `booking-status:${id}:${input.revision + 1}`, { bookingId: id, status: next });
      }
      await this.audit(tx, id, actor.id, 'status', { from: booking.status, to: next, reason: input.reason?.trim() || null });
    });
  }

  editTraveller(actor: AccountProfile, passengerId: string, input: EditTravellerInput) {
    return (input.email ? this.emailPolicy.validate(input.email) : Promise.resolve(undefined)).then(email => this.passengerMutation(actor, passengerId, input.revision, false, async (tx, booking) => {
      await this.requireEditable(tx, booking);
      if (input.phone === undefined) {
        await tx.query('UPDATE shuttle_booking_passengers SET full_name=? WHERE id=? AND booking_id=?',
          [input.fullName.trim(), passengerId, booking.id]);
      } else {
        if (!passengerPhone(input.phone)) {
          const [lead] = await tx.query('SELECT id FROM shuttle_booking_passengers WHERE booking_id=? ORDER BY id LIMIT 1', [booking.id]);
          if (!lead || String(lead.id) !== passengerId) throw new BadRequestException('Phone number is required for every additional passenger');
        }
        await tx.query('UPDATE shuttle_booking_passengers SET full_name=?,phone=? WHERE id=? AND booking_id=?',
          [input.fullName.trim(), passengerPhone(input.phone), passengerId, booking.id]);
      }
      if (input.email !== undefined) await tx.query('UPDATE shuttle_booking_passengers SET email=? WHERE id=? AND booking_id=?',
        [email ?? null, passengerId, booking.id]);
      await this.audit(tx, String(booking.id), actor.id, 'edit_traveller', { passengerId });
    }));
  }

  attendance(actor: AccountProfile, passengerId: string, input: AttendanceInput) {
    const dispatch = dispatchRoles.includes(actor.role);
    if (!dispatch && actor.role !== 'driver') throw new ForbiddenException();
    return this.passengerMutation(actor, passengerId, input.revision, true, async (tx, booking) => {
      if (!booking.trip_id || booking.status !== 'confirmed') throw new ConflictException('Booking is not on a confirmed shuttle manifest');
      const [trip] = await tx.query('SELECT driver_id FROM shuttle_trips WHERE id=? FOR UPDATE', [booking.trip_id]);
      if (!dispatch && String(trip?.driver_id) !== actor.id) throw new NotFoundException('Passenger not found');
      const [passenger] = await tx.query('SELECT checkin_status FROM shuttle_booking_passengers WHERE id=? AND booking_id=? FOR UPDATE', [passengerId, booking.id]);
      if (!passenger) throw new NotFoundException('Passenger not found');
      const status = input.status === 'checked_in' ? PassengerStatus.Boarded : input.status;
      const previous = passenger.checkin_status === PassengerStatus.DroppedOff ? PassengerStatus.Boarded : passenger.checkin_status;
      if (previous === status) throw new ConflictException('Passenger already has this attendance status');
      const regular = previous === PassengerStatus.Pending && (status === PassengerStatus.Boarded || status === PassengerStatus.NoShow);
      if (!regular && (!dispatch || !input.reason)) throw new ForbiddenException('Attendance corrections require dispatch and a reason');
      if (!dispatch && status === PassengerStatus.NoShow) await this.requirePassengerCall(tx, booking, actor.id, passengerId);
      await tx.query(`UPDATE shuttle_booking_passengers SET checkin_status=?,checked_by_driver_id=?,
        checked_at=IF(?='${PassengerStatus.Pending}',NULL,UTC_TIMESTAMP()),dropped_off_at=NULL WHERE id=? AND booking_id=?`,
      [status, dispatch || status === PassengerStatus.Pending ? null : actor.id, status, passengerId, booking.id]);
      await this.audit(tx, String(booking.id), actor.id, 'attendance', {
        passengerId, from: passenger.checkin_status, to: status, reason: input.reason,
      });
    });
  }

  transport(actor: AccountProfile, passengerId: string, input: PassengerTransportInput) {
    if (actor.role !== 'driver') throw new ForbiddenException();
    return this.passengerMutation(actor, passengerId, input.revision, true, async (tx, booking) => {
      if (String(booking.trip_id) !== input.tripId || booking.status !== BookingStatus.Confirmed) {
        throw new ConflictException('This passenger is no longer on the confirmed trip manifest');
      }
      // mutate already holds the trip row lock and checked the current assignment.
      const [trip] = await tx.query('SELECT status FROM shuttle_trips WHERE id=?', [booking.trip_id]);
      if (!['open', 'departed'].includes(trip?.status)) throw new ConflictException('Passenger progress can only be recorded on an open or departed trip');
      const [passenger] = await tx.query(
        'SELECT checkin_status FROM shuttle_booking_passengers WHERE id=? AND booking_id=? FOR UPDATE',
        [passengerId, booking.id],
      );
      if (!passenger) throw new NotFoundException('Passenger not found');
      if (input.action !== 'dropoff') {
        if (passenger.checkin_status !== PassengerStatus.Pending) throw new ConflictException('This passenger’s pickup has already been resolved');
        if (input.action === 'no_show') await this.requirePassengerCall(tx, booking, actor.id, passengerId);
        const status = input.action === 'no_show' ? PassengerStatus.NoShow : PassengerStatus.Boarded;
        await tx.query(`UPDATE shuttle_booking_passengers SET checkin_status=?,checked_by_driver_id=?,
          checked_at=UTC_TIMESTAMP() WHERE id=? AND booking_id=?`, [status, actor.id, passengerId, booking.id]);
      } else {
        if (passenger.checkin_status !== PassengerStatus.Boarded) {
          throw new ConflictException('Only a picked-up passenger awaiting drop-off can be dropped off');
        }
        await tx.query(`UPDATE shuttle_booking_passengers SET checkin_status=?,dropped_off_at=UTC_TIMESTAMP()
          WHERE id=? AND booking_id=?`, [PassengerStatus.DroppedOff, passengerId, booking.id]);
      }
      await this.audit(tx, String(booking.id), actor.id, 'transport', { passengerId, tripId: input.tripId, action: input.action });
    });
  }

  async callPassenger(actor: AccountProfile, passengerId: string, tripId: string) {
    if (actor.role !== 'driver') throw new ForbiddenException();
    if (!bookingId.test(passengerId) || !bookingId.test(tripId)) throw new NotFoundException('Passenger not found');
    const voice = this.config.get<Configuration['driverVoice']>('driverVoice');
    if (!voice) throw new ServiceUnavailableException('Masked calling is unavailable. Contact dispatch.');
    const driverPhone = actor.phoneVerified ? passengerPhone(actor.phone ?? undefined) : null;
    if (!driverPhone) throw new ConflictException('A verified driver phone is required');

    const [passenger] = await this.db.query(`SELECT p.booking_id,p.phone
      FROM shuttle_booking_passengers p JOIN shuttle_bookings b ON b.id=p.booking_id
      JOIN shuttle_trips t ON t.id=b.trip_id
      WHERE p.id=? AND t.id=? AND t.driver_id=? AND t.status IN ('open','departed')
        AND b.status='confirmed' AND p.checkin_status='${PassengerStatus.Pending}'`, [passengerId, tripId, actor.id]);
    if (!passenger) throw new NotFoundException('Passenger not found');
    const phone = passengerPhone(passenger.phone ?? undefined);
    if (!phone || phone === driverPhone) throw new ConflictException('Passenger calling is unavailable. Contact dispatch.');

    const key = createHash('sha256').update('driver-passenger-call:' + actor.id).digest();
    const permitted = await this.db.transaction(async tx => {
      await tx.query(`INSERT INTO hyper_core_auth_limits VALUES (?,1,UTC_TIMESTAMP(3)+INTERVAL 30 SECOND)
        ON DUPLICATE KEY UPDATE attempts=IF(expires_at<=UTC_TIMESTAMP(3),1,2),
        expires_at=IF(expires_at<=UTC_TIMESTAMP(3),VALUES(expires_at),expires_at)`, [key]);
      const [limit] = await tx.query('SELECT attempts FROM hyper_core_auth_limits WHERE scope_hash=?', [key]);
      return Number(limit.attempts) === 1;
    });
    if (!permitted) throw new HttpException('Wait 30 seconds between calls', 429);

    // Twilio rings the driver first. The passenger leg uses the same business caller ID.
    const body = new URLSearchParams({ To: driverPhone, From: voice.sender, Timeout: '20',
      Twiml: `<Response><Dial callerId="${voice.sender}" timeout="25" timeLimit="300"><Number>${phone}</Number></Dial></Response>` });
    try {
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${voice.sid}/Calls.json`, {
        method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${voice.sid}:${voice.token}`).toString('base64') },
        body, signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error('Call rejected');
    } catch {
      throw new ServiceUnavailableException('Could not confirm the call request. Contact dispatch if needed.');
    }
    await this.audit(this.db.manager, String(passenger.booking_id), actor.id, 'driver_call_requested', { passengerId, tripId });
  }

  private async requirePassengerCall(tx: EntityManager, booking: Booking, driverId: string, passengerId: string) {
    const [attempt] = await tx.query(`SELECT 1 FROM hyper_core_booking_audit
      WHERE booking_id=? AND actor_id=? AND action='driver_call_requested'
        AND JSON_VALUE(details,'$.passengerId')=? AND JSON_VALUE(details,'$.tripId')=? LIMIT 1`,
    [booking.id, driverId, passengerId, String(booking.trip_id)]);
    if (!attempt) throw new ConflictException('Call the passenger before marking them as a no-show');
  }

  private async passengerMutation(
    actor: AccountProfile, id: string, revision: number, driverAllowed: boolean,
    work: (tx: EntityManager, booking: Booking) => Promise<void>,
  ) {
    if (!bookingId.test(id)) throw new NotFoundException('Passenger not found');
    const [row] = await this.db.query('SELECT booking_id FROM shuttle_booking_passengers WHERE id=?', [id]);
    if (!row) throw new NotFoundException('Passenger not found');
    return this.mutate(actor, String(row.booking_id), revision, work, driverAllowed);
  }

  private mutate(actor: AccountProfile, id: string, revision: number, work: (tx: EntityManager, booking: Booking) => Promise<void>, driverAllowed = false) {
    if (!bookingId.test(id)) throw new NotFoundException('Booking not found');
    return writeTransaction(this.db, async tx => {
      const [booking]: Booking[] = await tx.query(`SELECT id,user_id,account_type,trip_id,passenger_total,status,
        payment_status,payment_method,stripe_session_id,stripe_payment_intent,pickup_address_id,dropoff_address_id,
        pickup_point_id,dropoff_point_id,booker_name,promo_code,discount_amount,hyper_core_revision
        FROM shuttle_bookings WHERE id=? AND trip_id IS NOT NULL FOR UPDATE`, [id]);
      if (!booking) throw new NotFoundException('Booking not found');
      const staff = dispatchRoles.includes(actor.role);
      const owns = ['customer','hotel','corporate'].includes(actor.role) && String(booking.user_id) === actor.id;
      if (!staff && !owns) {
        if (!(driverAllowed && actor.role === 'driver' && booking.trip_id)) throw new NotFoundException('Booking not found');
        const [trip] = await tx.query('SELECT driver_id FROM shuttle_trips WHERE id=? FOR UPDATE', [booking.trip_id]);
        if (String(trip?.driver_id) !== actor.id) throw new NotFoundException('Booking not found');
      }
      if (booking.hyper_core_revision !== revision) throw new ConflictException('Booking changed. Reload it before editing');
      await work(tx, booking);
      await tx.query('UPDATE shuttle_bookings SET hyper_core_revision=hyper_core_revision+1 WHERE id=?', [id]);
      return { id, revision: revision + 1 };
    });
  }

  private async requireEditable(tx: EntityManager, booking: Booking) {
    if (!holdsSeats(booking.status)) throw new ConflictException('Booking can no longer be edited');
    if (booking.trip_id) {
      const trip = await this.pricing.trip(tx, booking.trip_id);
      if (!trip.departure_time || ['departed','completed','cancelled'].includes(trip.status) ||
          (trip.estimated_departure_at || `${trip.trip_date} ${trip.departure_time}`) <= localNow()) throw new ConflictException('Trip can no longer be edited');
    } else throw new ConflictException('Booking has no editable trip');
  }

  private requireDispatch(actor: AccountProfile) {
    if (!dispatchRoles.includes(actor.role)) throw new ForbiddenException();
  }

  private async audit(tx: EntityManager, bookingId: string, actorId: string | null, action: string, details: object) {
    await tx.query('INSERT INTO hyper_core_booking_audit (booking_id,actor_id,action,details) VALUES (?,?,?,?)',
      [bookingId, actorId, action, JSON.stringify(details)]);
  }
}
