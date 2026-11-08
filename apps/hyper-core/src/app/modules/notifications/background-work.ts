import { DataSource } from 'typeorm';
import { Configuration } from '../../shared/configuration/configuration';
import { localNow } from '../bookings/booking-pricing';
import { PaymentsService } from '../payments/payments.service';
import { Notification, NotificationProvider } from './delivery';

type Reminder = { bookingId: string; tripId: string; departure: string; minutes: 60 | 120 | 1440 };
type Notice = { bookingId: string; status: string };
const departure = "CONCAT(t.trip_date,' ',t.departure_time)";
const reminderKey = (minutes: number) => `CONCAT('reminder:',b.id,':',t.id,':',${departure},':',${minutes})`;
const reminderFlag = (minutes: number) => minutes === 1440 ? 'reminder_24_sent' : minutes === 60 ? 'reminder_1_sent' : 'reminder_2_sent';
const notSent = (minutes: number) => minutes === 1440
  ? 'COALESCE(b.reminder_24_sent,0)=0' : 'COALESCE(b.reminder_1_sent,0)=0 AND COALESCE(b.reminder_2_sent,0)=0';

export class BackgroundWork {
  constructor(private readonly db: DataSource, private readonly provider: NotificationProvider,
    private readonly payments: PaymentsService, private readonly reminders: Configuration['reminders'],
    private readonly paymentEnabled: boolean) {}

  async schedule() {
    if (this.reminders.enabled) {
      await this.scheduleReminders(this.reminders.short);
      await this.scheduleReminders(1440);
    }
    if (this.paymentEnabled) await this.schedulePayments();
  }

  async run(topic: string, payload: unknown, key: string) {
    switch (topic) {
      case 'notification': return this.provider.send(payload as Notification, key);
      case 'reminder': return this.reminder(payload as Reminder, key);
      case 'booking-notice': return this.notice(payload as Notice, key);
      case 'payment-reconcile': return this.payments.reconcileAttempt((payload as { paymentId: string }).paymentId);
      default: throw new Error('Unknown outbox topic');
    }
  }

  private async scheduleReminders(minutes: number) {
    const from = localNow(minutes === 1440 ? this.reminders.short : 0);
    const to = localNow(minutes);
    const key = reminderKey(minutes);
    const [fromDate, fromTime] = from.split(' ');
    const [toDate, toTime] = to.split(' ');
    await this.db.query(`
      INSERT INTO hyper_core_outbox (topic,dedupe_key,payload,available_at)
      SELECT 'reminder',${key},JSON_OBJECT('bookingId',CAST(b.id AS CHAR),'tripId',CAST(t.id AS CHAR),
        'departure',${departure},'minutes',?),UTC_TIMESTAMP(3)
      FROM shuttle_trips t JOIN shuttle_bookings b ON b.trip_id=t.id
      LEFT JOIN hyper_core_outbox o ON o.dedupe_key=${key}
      WHERE t.trip_date BETWEEN ? AND ?
        AND (t.trip_date>? OR (t.trip_date=? AND t.departure_time>?))
        AND (t.trip_date<? OR (t.trip_date=? AND t.departure_time<=?))
        AND b.status='confirmed' AND t.active=1 AND t.status IN ('open','scheduled','full','delayed')
        AND ${notSent(minutes)} AND o.id IS NULL
      ORDER BY t.trip_date,t.departure_time,b.id LIMIT 200
      ON DUPLICATE KEY UPDATE dedupe_key=VALUES(dedupe_key)`, [minutes, fromDate, toDate, fromDate, fromDate, fromTime, toDate, toDate, toTime]);
  }

  private async schedulePayments() {
    const bucket = Math.floor(Date.now() / 300000);
    await this.db.query(`
      INSERT INTO hyper_core_outbox (topic,dedupe_key,payload,available_at)
      SELECT 'payment-reconcile',CONCAT('payment:',a.payment_id,':',?),JSON_OBJECT('paymentId',CAST(a.payment_id AS CHAR)),UTC_TIMESTAMP(3)
      FROM hyper_core_card_attempts a JOIN shuttle_payments p ON p.id=a.payment_id AND p.booking_id=a.booking_id
      JOIN shuttle_bookings b ON b.id=a.booking_id
      LEFT JOIN hyper_core_outbox current_job ON current_job.dedupe_key=CONCAT('payment:',a.payment_id,':',?)
      WHERE p.status='pending' AND b.payment_method='card' AND current_job.id IS NULL
        AND (a.session_id IS NOT NULL OR (a.creation_started=0 AND a.expires_at<=UNIX_TIMESTAMP()+1800))
        AND NOT EXISTS (SELECT 1 FROM hyper_core_outbox pending
          WHERE pending.dedupe_key LIKE CONCAT('payment:',a.payment_id,':%')
            AND pending.completed_at IS NULL)
      ORDER BY a.payment_id LIMIT 100 ON DUPLICATE KEY UPDATE dedupe_key=VALUES(dedupe_key)`, [bucket,bucket]);
  }

  private async reminder(job: Reminder, key: string) {
    if (job.minutes !== 1440 && job.minutes !== this.reminders.short) return;
    const from = localNow(job.minutes === 1440 ? this.reminders.short : 0);
    const [booking] = await this.db.query(`
      SELECT b.booker_email,b.booking_number FROM shuttle_bookings b JOIN shuttle_trips t ON t.id=b.trip_id
      WHERE b.id=? AND t.id=? AND ${departure}=? AND ${departure}>? AND ${departure}<=?
        AND b.status='confirmed' AND t.active=1 AND t.status IN ('open','scheduled','full','delayed') AND ${notSent(job.minutes)}`,
    [job.bookingId, job.tripId, job.departure, from, localNow(job.minutes)]);
    if (!booking) return;
    await this.provider.send({ channel: 'email', recipient: booking.booker_email, template: 'reminder',
      parameters: { subject: `Hyperlane Shuttle reminder — ${booking.booking_number}`,
        text: `Booking ${booking.booking_number} departs ${job.departure} Vancouver time. Please arrive 10 minutes before departure.` } }, key);
    await this.db.query(`UPDATE shuttle_bookings b JOIN shuttle_trips t ON t.id=b.trip_id SET b.${reminderFlag(job.minutes)}=1
      WHERE b.id=? AND t.id=? AND ${departure}=? AND b.status='confirmed'`, [job.bookingId, job.tripId, job.departure]);
  }

  private async notice(job: Notice, key: string) {
    const [booking] = await this.db.query('SELECT booker_email,booking_number FROM shuttle_bookings WHERE id=? AND status=?', [job.bookingId,job.status]);
    if (!booking) return;
    await this.provider.send({ channel: 'email', recipient: booking.booker_email, template: 'booking-status',
      parameters: { subject: `Hyperlane Shuttle booking ${booking.booking_number}`,
        text: `Your booking ${booking.booking_number} is ${job.status.replace(/_/g, ' ')}.` } }, key);
  }
}
