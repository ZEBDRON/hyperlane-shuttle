import { writeTransaction } from '../../shared/database/transaction-retry';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { enqueue } from '../../shared/database/commands';
import { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { DataSource, EntityManager } from 'typeorm';
import { BookingsService } from '../bookings/bookings.service';
import { BookingPricing, cents } from '../bookings/booking-pricing';
import { CancelBookingInput, bookingId } from '../bookings/booking.dto';
import { Stripe, StripeEvent, StripeSession } from './stripe';
import { CustomerEmailPolicy } from '../../shared/email/customer-email-policy';

const staff = ['super_admin', 'airport_admin', 'dispatcher'];
const events = new Set(['checkout.session.completed', 'checkout.session.expired',
  'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed']);
interface Attempt {
  payment_id: number; booking_id: number; token: string; channel: 'public' | 'kiosk';
  expires_at: number; creation_started: number; session_id: string | null; intent_id: string | null;
  booking_number: string; amount: string; total_amount: string; trip_id: number | null;
  booking_status: string; payment_status: string; attempt_status: string; payment_method: string;
  stripe_session_id: string | null; stripe_payment_intent: string | null; promo_code: string | null; discount_amount: string;
}
const selectAttempt = `SELECT a.*,p.amount,p.status AS attempt_status,b.booking_number,b.total_amount,b.trip_id,
  b.status AS booking_status,b.payment_status,b.payment_method,b.stripe_session_id,b.stripe_payment_intent,b.promo_code,b.discount_amount
  FROM hyper_core_card_attempts a JOIN shuttle_payments p ON p.id=a.payment_id AND p.booking_id=a.booking_id AND p.method='card'
  JOIN shuttle_bookings b ON b.id=a.booking_id`;

@Injectable()
export class PaymentsService {
  private readonly emailPolicy: CustomerEmailPolicy;
  constructor(private readonly db: DataSource, private readonly stripe: Stripe, private readonly pricing: BookingPricing, private readonly bookings: BookingsService, private readonly config: ConfigService) {
    this.emailPolicy = new CustomerEmailPolicy(config.get?.('appEnv'));
  }

  async cancelBooking(actor: AccountProfile, id: string, input: CancelBookingInput) {
    const booking = await this.bookings.cancellationSnapshot(actor, id, input);
    const expiredSessions: string[] = [];
    if (booking.status !== 'cancelled' && booking.payment_method === 'card') {
      const attempts: Attempt[] = await this.db.query(
        selectAttempt + " WHERE a.booking_id=? AND p.status='pending' ORDER BY a.payment_id", [id],
      );
      for (const attempt of attempts) {
        if (!attempt.session_id) {
          if (attempt.creation_started) throw new ConflictException('Card checkout is being prepared. Please try again shortly.');
          continue;
        }
        let session = await this.stripe.retrieve(attempt.session_id);
        if (session.id !== attempt.session_id || !this.matches(attempt, session)) throw new ConflictException('Checkout Session does not match this booking');
        if (session.status === 'open' && session.payment_status === 'unpaid') {
          try { session = await this.stripe.expire(attempt.session_id); }
          catch { session = await this.stripe.retrieve(attempt.session_id); }
        }
        if (session.id !== attempt.session_id || !this.matches(attempt, session)) throw new ConflictException('Checkout Session does not match this booking');
        if (session.status === 'complete' && session.payment_status === 'paid') {
          await this.apply(attempt.token, session);
          throw new ConflictException('Payment completed while cancelling. Refresh your bookings and review the payment before cancelling again.');
        }
        if (session.status !== 'expired' || session.payment_status !== 'unpaid') {
          throw new ConflictException('Payment is being processed. Please try again shortly or contact dispatch.');
        }
        expiredSessions.push(session.id);
      }
    }
    return this.bookings.cancel(actor, id, input, expiredSessions);
  }

  async publicCheckout(actor: AccountProfile, id: string, start: boolean) {
    if (!bookingId.test(id) || (!staff.includes(actor.role) && !['customer','hotel','corporate'].includes(actor.role))) {
      throw new NotFoundException('Booking not found');
    }
    const [booking] = await this.db.query('SELECT user_id FROM shuttle_bookings WHERE id=?', [id]);
    if (!booking || (!staff.includes(actor.role) && String(booking.user_id) !== actor.id)) throw new NotFoundException('Booking not found');
    const [attempt] = !start && staff.includes(actor.role) ? await this.db.query(
      'SELECT channel FROM hyper_core_card_attempts WHERE booking_id=? ORDER BY payment_id DESC LIMIT 1', [id]) : [];
    return this.checkout(id, attempt?.channel ?? 'public', start);
  }

  async checkout(id: string, channel: 'public' | 'kiosk', start: boolean) {
    const [booking] = await this.db.query('SELECT booking_number,booker_email,status,payment_method,payment_status,total_amount FROM shuttle_bookings WHERE id=?', [id]);
    if (!booking) throw new NotFoundException('Booking not found');
    if (start && booking.status === 'pending_payment') await this.emailPolicy.validate(booking.booker_email);
    const [attempt]: Attempt[] = booking.payment_method === 'card'
      ? await this.db.query(selectAttempt + ' WHERE a.booking_id=? AND a.channel=? ORDER BY a.payment_id DESC LIMIT 1', [id, channel])
      : [];
    if (booking.payment_method === 'card' && !attempt) throw new ConflictException('This card booking requires operator reconciliation');
    let checkoutUrl: string | undefined;
    if (attempt?.session_id && attempt.attempt_status === 'pending') {
      const session = await this.stripe.retrieve(attempt.session_id);
      await this.apply(attempt.token, session);
      checkoutUrl = this.openUrl(session, attempt);
    } else if (attempt?.attempt_status === 'pending' && booking.status === 'pending_payment') {
      const create = await this.prepare(attempt, start);
      if (create) {
        // Stable metadata, parameters and provider key survive a crash between the POST and the local commit.
        const session = await this.stripe.create({
          bookingId: id, bookingNumber: attempt.booking_number, paymentId: String(attempt.payment_id),
          token: attempt.token, channel, expiresAt: attempt.expires_at, amount: cents(attempt.amount),
        });
        await this.apply(attempt.token, session);
        checkoutUrl = this.openUrl(session, attempt);
      }
    }
    const [current] = await this.db.query('SELECT status,payment_status FROM shuttle_bookings WHERE id=?', [id]);
    if (!current) throw new NotFoundException('Booking not found');
    return {
      id, bookingNumber: booking.booking_number, totalCents: cents(booking.total_amount),
      status: current.status, paymentStatus: current.payment_status, paymentMethod: booking.payment_method,
      ...(checkoutUrl && current.status === 'pending_payment' ? { checkoutUrl } : {}),
    };
  }

  private async prepare(original: Attempt, start: boolean) {
    return writeTransaction(this.db, async tx => {
      await tx.query('SELECT id FROM shuttle_bookings WHERE id=? FOR UPDATE', [original.booking_id]);
      const [attempt]: Attempt[] = await tx.query(selectAttempt + ' WHERE a.payment_id=? FOR UPDATE', [original.payment_id]);
      if (!attempt || attempt.session_id || attempt.attempt_status !== 'pending' || attempt.booking_status !== 'pending_payment') return false;
      // Stripe needs at least 30 minutes on a new Checkout Session. A never-started attempt is safe to release.
      if (!attempt.creation_started && attempt.expires_at <= Math.floor(Date.now() / 1000) + 1800) {
        await this.expired(tx, attempt, 'Checkout was never started');
        return false;
      }
      if (!start) return false;
      await tx.query('UPDATE hyper_core_card_attempts SET creation_started=1 WHERE payment_id=?', [attempt.payment_id]);
      return true;
    });
  }

  async reconcileAttempt(paymentId: string) {
    const [attempt]: Attempt[] = await this.db.query(selectAttempt + ' WHERE a.payment_id=?', [paymentId]);
    if (!attempt || attempt.attempt_status !== 'pending') return;
    if (!attempt.session_id) {
      await this.prepare(attempt, false);
      return;
    }
    const session = await this.stripe.retrieve(attempt.session_id);
    await this.apply(attempt.token, session);
  }

  async manual(actorId: string, id: string, paymentId: string) {
    if (!bookingId.test(id) || !bookingId.test(paymentId)) throw new NotFoundException('Payment attempt not found');
    return writeTransaction(this.db, async tx => {
      const [booking] = await tx.query('SELECT payment_method,payment_status,total_amount,status FROM shuttle_bookings WHERE id=? FOR UPDATE', [id]);
      const [payment] = await tx.query('SELECT method,status,amount FROM shuttle_payments WHERE id=? AND booking_id=? FOR UPDATE', [paymentId, id]);
      if (!booking || !payment) throw new NotFoundException('Payment attempt not found');
      if (!['manual','invoice'].includes(payment.method) || booking.payment_method !== payment.method ||
          cents(payment.amount) !== cents(booking.total_amount)) throw new ConflictException('Only matching manual or invoice attempts can be recorded here');
      if (payment.status === 'paid' && booking.payment_status === 'paid') return { paymentStatus: 'paid' };
      if (payment.status !== 'pending' || ['paid','refunded'].includes(booking.payment_status) ||
          !['pending_confirmation','confirmed','completed'].includes(booking.status)) throw new ConflictException('Booking cannot record this payment');
      await tx.query("UPDATE shuttle_payments SET status='paid' WHERE id=? AND booking_id=?", [paymentId,id]);
      await tx.query("UPDATE shuttle_bookings SET payment_status='paid',hyper_core_revision=hyper_core_revision+1 WHERE id=?", [id]);
      await tx.query("INSERT INTO hyper_core_booking_audit (booking_id,actor_id,action,details) VALUES (?,?,'manual_paid',?)",
        [id, actorId, JSON.stringify({ paymentId })]);
      return { paymentStatus: 'paid' };
    });
  }

  async webhook(event: StripeEvent) {
    await this.db.query(`INSERT INTO hyper_core_stripe_events (id,event_type) VALUES (?,?)
      ON DUPLICATE KEY UPDATE id=id`, [event.id, event.type]);
    const [receipt] = await this.db.query('SELECT state FROM hyper_core_stripe_events WHERE id=?', [event.id]);
    if (receipt.state !== 'received') return;
    const token = event.data?.object?.metadata?.hyper_core_attempt;
    if (!events.has(event.type) || !/^[a-f0-9]{48}$/.test(token ?? '')) {
      await this.db.query("UPDATE hyper_core_stripe_events SET state='ignored',processed_at=UTC_TIMESTAMP(3) WHERE id=? AND state='received'", [event.id]);
      return;
    }
    const session = await this.stripe.retrieve(event.data.object.id);
    if (session.id !== event.data.object.id) throw new ConflictException('Provider returned a different Checkout Session');
    await this.apply(token, session, event.id);
  }

  private async apply(token: string, session: StripeSession, eventId?: string) {
    await writeTransaction(this.db, async tx => {
      const [link] = await tx.query('SELECT booking_id FROM hyper_core_card_attempts WHERE token=?', [token]);
      if (!link) throw new ConflictException('Unknown Checkout attempt');
      // Serialize with booking mutations before locking attempt/payment rows.
      const [booking] = await tx.query('SELECT id FROM shuttle_bookings WHERE id=? FOR UPDATE', [link.booking_id]);
      if (!booking) throw new ConflictException('Unknown Checkout booking');
      if (eventId) {
        const [event] = await tx.query('SELECT state FROM hyper_core_stripe_events WHERE id=? FOR UPDATE', [eventId]);
        if (event.state !== 'received') return;
      }
      const [attempt]: Attempt[] = await tx.query(selectAttempt + ' WHERE a.token=? FOR UPDATE', [token]);
      if (!attempt || !this.matches(attempt, session)) throw new ConflictException('Checkout Session does not match its payment attempt');
      await tx.query('UPDATE hyper_core_card_attempts SET session_id=?,intent_id=COALESCE(intent_id,?) WHERE payment_id=?',
        [session.id, session.payment_intent, attempt.payment_id]);
      if (session.payment_status === 'paid' && session.status === 'complete' && session.payment_intent) {
        await this.paid(tx, attempt, session);
      } else if (session.status === 'expired' && session.payment_status === 'unpaid' && attempt.attempt_status === 'pending') {
        await this.expired(tx, attempt);
      } else if (!attempt.stripe_session_id && attempt.booking_status === 'pending_payment' && attempt.payment_status === 'unpaid') {
        await tx.query("UPDATE shuttle_bookings SET stripe_session_id=?,payment_status='pending',hyper_core_revision=hyper_core_revision+1 WHERE id=?",
          [session.id, attempt.booking_id]);
      }
      if (eventId) await tx.query("UPDATE hyper_core_stripe_events SET state='processed',processed_at=UTC_TIMESTAMP(3) WHERE id=?", [eventId]);
    });
  }

  private matches(attempt: Attempt, session: StripeSession) {
    const metadata = session.metadata;
    return /^cs_(test|live)_[A-Za-z0-9_]{1,240}$/.test(session.id) &&
      session.mode === 'payment' && session.currency === this.stripe.options.currency &&
      session.client_reference_id === attempt.booking_number && attempt.payment_method === 'card' &&
      session.amount_total === cents(attempt.amount) && session.amount_total === cents(attempt.total_amount) &&
      metadata?.hyper_core_attempt === attempt.token && metadata.booking_id === String(attempt.booking_id) &&
      metadata.payment_id === String(attempt.payment_id) && metadata.channel === attempt.channel &&
      (!attempt.session_id || attempt.session_id === session.id) &&
      (!attempt.intent_id || !session.payment_intent || attempt.intent_id === session.payment_intent) &&
      (!session.payment_intent || /^pi_[A-Za-z0-9_]{1,250}$/.test(session.payment_intent));
  }

  private openUrl(session: StripeSession, attempt: Attempt) {
    if (attempt.booking_status !== 'pending_payment' || session.status !== 'open' || session.payment_status !== 'unpaid' || !session.url) return;
    const url = new URL(session.url);
    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new ConflictException('Unexpected Checkout URL');
    return session.url;
  }

  private async paid(tx: EntityManager, a: Attempt, session: StripeSession) {
    if (a.attempt_status === 'paid' || a.attempt_status === 'refunded') return;
    await tx.query("UPDATE shuttle_payments SET status='paid',reference=? WHERE id=? AND booking_id=?",
      [session.payment_intent, a.payment_id, a.booking_id]);
    const differentPayment = (a.payment_status === 'paid' || a.payment_status === 'refunded') &&
      a.stripe_payment_intent !== session.payment_intent;
    if (!differentPayment && a.payment_status !== 'refunded') {
      await tx.query(`UPDATE shuttle_bookings SET payment_status='paid',stripe_session_id=?,stripe_payment_intent=?,
        status=IF(status='pending_payment','pending_confirmation',status),hyper_core_revision=hyper_core_revision+1 WHERE id=?`,
      [session.id, session.payment_intent, a.booking_id]);
      if (a.booking_status === 'pending_payment' && this.config.get<boolean>('notifications.enabled')) {
        await enqueue(tx, 'booking-notice', `booking-paid:${a.payment_id}`, { bookingId: String(a.booking_id), status: 'pending_confirmation' });
      }
    }
    await this.audit(tx, a, differentPayment || ['cancelled','rejected'].includes(a.booking_status)
      ? 'stripe_reconcile_required' : 'stripe_paid');
  }

  private async expired(tx: EntityManager, a: Attempt, reason = 'Verified Stripe Checkout expiry') {
    await tx.query("UPDATE shuttle_payments SET status='failed' WHERE id=? AND booking_id=? AND status='pending'", [a.payment_id, a.booking_id]);
    const [other] = await tx.query("SELECT id FROM shuttle_payments WHERE booking_id=? AND id<>? AND status IN ('pending','paid') LIMIT 1", [a.booking_id, a.payment_id]);
    if (other || a.booking_status !== 'pending_payment' || a.payment_status === 'paid' ||
        (a.stripe_session_id && a.stripe_session_id !== a.session_id)) return;
    await this.pricing.lockTrips(tx, a.trip_id);
    const promo = a.promo_code && cents(a.discount_amount) > 0 ? await this.pricing.promo(tx, a.promo_code, true) : null;
    await tx.query(`UPDATE shuttle_bookings SET status='cancelled',payment_status='unpaid',
      cancellation_reason=?,hyper_core_revision=hyper_core_revision+1 WHERE id=?`, [reason, a.booking_id]);
    if (promo) await this.pricing.reconcilePromo(tx, promo);
    await this.audit(tx, a, 'stripe_expired');
  }

  private async audit(tx: EntityManager, a: Attempt, action: string) {
    await tx.query('INSERT INTO hyper_core_booking_audit (booking_id,action,details) VALUES (?,?,?)',
      [a.booking_id, action, JSON.stringify({ paymentId: String(a.payment_id) })]);
  }
}
