import { writeTransaction } from '../../shared/database/transaction-retry';
import { BadRequestException, Body, Controller, Get, Headers, Post, Query, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Configuration } from '../../shared/configuration/configuration';
import { enqueue, idempotent } from '../../shared/database/commands';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { Notification } from './delivery';
import { bookingRecipients } from './booking-recipients';

const id = /^[1-9]\d{0,9}$/;
class DispatchMessageInput {
  @IsIn(['trip','status','booking']) target: 'trip' | 'status' | 'booking';
  @IsOptional() @Matches(id) tripId?: string;
  @IsOptional() @Matches(id) bookingId?: string;
  @IsOptional() @IsIn(['pending_payment','pending_confirmation','confirmed','rejected','cancelled','completed','no_show']) status?: string;
  @IsIn(['email','sms','both','whatsapp']) channel: 'email' | 'sms' | 'both' | 'whatsapp';
  @IsString() @Matches(/\S/) @MaxLength(255) subject: string;
  @IsString() @Matches(/\S/) @MaxLength(1200) message: string;
}

@Controller('admin/messages')
@UseGuards(SessionGuard, RolesGuard)
@Roles('super_admin','airport_admin','dispatcher')
export class DispatchController {
  constructor(private readonly db: DataSource, private readonly config: ConfigService) {}

  @Get()
  @Roles('super_admin','airport_admin','dispatcher','read_only')
  async history(@Query() query: PaginationDto) {
    const offset = (query.page - 1) * query.pageSize;
    if (!Number.isSafeInteger(offset)) throw new BadRequestException('Invalid page');
    const rows = await this.db.query(`SELECT id,trip_id AS tripId,booking_id AS bookingId,sent_by_user_id AS senderId,channel,
      target_type AS target,subject,message,recipient_count AS recipientCount,created_at AS createdAt FROM shuttle_messages
      ORDER BY id DESC LIMIT ? OFFSET ?`, [query.pageSize, offset]);
    const [count] = await this.db.query('SELECT COUNT(*) AS total FROM shuttle_messages');
    return { items: rows.map(row => ({ ...row, id: String(row.id) })), total: Number(count.total), page: query.page, pageSize: query.pageSize };
  }

  @Post()
  async send(@Req() req: AuthenticatedRequest, @Headers('idempotency-key') key: string, @Body() input: DispatchMessageInput) {
    const policy = this.config.getOrThrow<Configuration['notifications']>('notifications');
    if (!policy.enabled || (input.channel === 'whatsapp' && !policy.whatsapp)) throw new ServiceUnavailableException('Dispatch channel is disabled');
    const target = input.target === 'trip' ? input.tripId : input.target === 'booking' ? input.bookingId : input.status;
    if (!target || Number(!!input.tripId) + Number(!!input.bookingId) + Number(!!input.status) !== 1) {
      throw new BadRequestException('Select one dispatch target');
    }
    const condition = input.target === 'trip' ? "trip_id=? AND status IN ('confirmed','pending_confirmation')"
      : input.target === 'booking' ? 'id=?' : 'status=?';
    const channels: Notification['channel'][] = input.channel === 'both' ? ['email','sms'] : [input.channel];
    const actor = req.principal.id;
    return writeTransaction(this.db, tx => idempotent(tx, actor + ':dispatch', key ?? '',
      JSON.stringify([input.target,target,input.channel,input.subject,input.message]), async () => {
        const bookings = await tx.query(`SELECT id,booker_email,booker_phone FROM shuttle_bookings
          WHERE ${condition} ORDER BY id LIMIT 1001`, [target]);
        if (bookings.length > 1000) throw new BadRequestException('Select a smaller dispatch group');
        const passengers: { booking_id: number; email: string | null; phone: string | null }[] = bookings.length
          ? await tx.query(`SELECT booking_id,email,phone FROM shuttle_booking_passengers WHERE booking_id IN (${bookings.map(() => '?').join(',')})`, bookings.map(booking => booking.id)) : [];
        const byBooking = new Map<string, typeof passengers>();
        for (const passenger of passengers) {
          const id = String(passenger.booking_id);
          if (!byBooking.has(id)) byBooking.set(id, []);
          byBooking.get(id)!.push(passenger);
        }
        const recipients = new Map<string, Notification>();
        let bookingCount = 0;
        for (const booking of bookings) {
          let targeted = false;
          for (const [contact, recipient] of bookingRecipients({ email: booking.booker_email, phone: booking.booker_phone }, byBooking.get(String(booking.id)) ?? [], channels)) {
            targeted = true;
            recipients.set(contact, { ...recipient, template: 'dispatch',
              parameters: { subject: input.subject, text: input.message } });
          }
          if (targeted) bookingCount++;
        }
        if (!recipients.size) throw new BadRequestException('No reachable contacts in this group');
        const history = await tx.query(`INSERT INTO shuttle_messages
          (trip_id,booking_id,sent_by_user_id,channel,target_type,subject,message,recipient_count) VALUES (?,?,?,?,?,?,?,?)`,
        [input.tripId ?? null,input.bookingId ?? null,actor,input.channel,input.target === 'status' ? 'status:' + target : input.target,
          input.subject,input.message,bookingCount]);
        for (const [contact, notification] of recipients) {
          await enqueue(tx, 'notification', 'dispatch:' + history.insertId + ':' + createHash('sha256').update(contact).digest('hex'), notification);
        }
        return { id: String(history.insertId), recipientCount: bookingCount, queued: recipients.size };
      }));
  }
}
