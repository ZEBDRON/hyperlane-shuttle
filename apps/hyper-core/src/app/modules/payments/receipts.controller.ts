import { Controller, Get, NotFoundException, Param, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import PDFDocument from 'pdfkit';
import { join } from 'node:path';
import { drawReceipt } from './receipt-layout';
import { type AuthenticatedRequest, SessionGuard } from '../../shared/http/security';
import { BookingAccess } from '../auth/booking-access.controller';
import { cents } from '../bookings/booking-pricing';

const escape = (value: string) => value.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const cad = (amount: number) => 'CAD $' + (amount / 100).toFixed(2);

@Controller('bookings/:id')
@UseGuards(SessionGuard)
export class ReceiptsController {
  constructor(private readonly bookings: BookingAccess) {}

  @Get('receipt')
  async html(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Res() response: Response) {
    const { title, lines } = await this.receipt(req, id);
    response.type('html').send(`<!doctype html><html lang="en"><meta charset="UTF-8"><title>${escape(title)}</title>
      <main><h1>${escape(title)}</h1><p>Hyperlane Shuttle</p><dl>
      ${lines.map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`).join('')}
      </dl></main></html>`);
  }

  @Get('receipt.pdf')
  async pdf(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Res() response: Response) {
    const receipt = await this.receipt(req, id);
    const doc = new PDFDocument({ size: 'LETTER', margin: 0, info: { Title: receipt.title } });
    drawReceipt(doc, receipt, join(__dirname, 'assets/receipt-logo.png'));
    const name = (receipt.passengerName ?? '').replace(/[\s\p{Cc}<>:"/\\|?*]+/gu, '-').replace(/^[.-]+|[.-]+$/g, '');
    response.attachment(`${name || 'receipt'}-${receipt.bookingId}.pdf`).type('application/pdf');
    doc.on('error', error => response.destroy(error));
    doc.pipe(response);
    doc.end();
  }

  private async receipt(req: AuthenticatedRequest, id: string) {
    if (req.principal.role === 'driver') throw new NotFoundException('Receipt not found');
    const booking = await this.bookings.detail(req.principal, id);
    if (booking.paymentStatus !== 'paid') throw new NotFoundException('Receipt not found');
    const subtotal = cents(booking.subtotalAmount);
    const discount = cents(booking.discountAmount);
    const total = cents(booking.totalAmount);
    const tax = Math.max(0, total - Math.max(0, subtotal - discount));
    const lines: [string, string][] = [
      ['Booking', booking.bookingNumber], ['Booker', booking.bookerName],
      ['From', booking.pickupAddress || booking.pickupName || '—'],
      ['To', booking.dropoffAddress || booking.dropoffName || '—'],
      ['Vancouver departure', [booking.tripDate, booking.departureTime].filter(Boolean).join(' ')],
      ['Passengers', String(booking.passengerTotal)], ['Subtotal', cad(subtotal)],
      ['Discount', cad(discount)], ['GST', cad(tax)], ['Total paid', cad(total)],
    ];
    return {
      title: 'Shuttle payment receipt', lines,
      bookingId: booking.id,
      bookingNumber: String(booking.bookingNumber), passengerName: booking.bookerName,
      phone: booking.bookerPhone, email: booking.bookerEmail,
      from: booking.fromName, to: booking.toName,
      pickup: booking.pickupAddress || booking.pickupName,
      dropoff: booking.dropoffAddress || booking.dropoffName,
      date: booking.tripDate, time: booking.departureTime,
      subtotal, customFee: cents(booking.customLocationFee ?? 0), discount, tax, total,
    };
  }
}
