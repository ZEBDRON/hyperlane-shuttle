import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Configuration } from '../../shared/configuration/configuration';

export interface StripeSession {
  id: string; mode: string; url: string | null; client_reference_id: string;
  amount_total: number; currency: string; payment_status: string; status: string;
  payment_intent: string | null; metadata: Record<string, string>;
}
export interface StripeEvent {
  id: string; type: string; data: { object: { id?: string; metadata?: Record<string, string> } };
}

@Injectable()
export class Stripe {
  readonly options: Configuration['stripe'];
  constructor(config: ConfigService) {
    this.options = config.getOrThrow<Configuration['stripe']>('stripe');
  }

  verify(raw: Buffer | undefined, header: string | undefined): StripeEvent {
    if (!this.options.enabled || !this.options.webhook || !raw || !header) throw new BadRequestException('Invalid Stripe signature');
    const items = header.split(',').map(entry => entry.trim().split('=', 2));
    const timestamps = items.filter(([key]) => key === 't');
    const timestamp = timestamps[0]?.[1];
    if (timestamps.length !== 1 || !/^\d{1,12}$/.test(timestamp) ||
        Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) throw new BadRequestException('Invalid Stripe signature');
    const digest = createHmac('sha256', this.options.webhook).update(timestamp + '.').update(raw).digest();
    if (!items.some(([key, value]) => key === 'v1' && /^[a-f0-9]{64}$/i.test(value) &&
        timingSafeEqual(digest, Buffer.from(value, 'hex')))) throw new BadRequestException('Invalid Stripe signature');
    const event = JSON.parse(raw.toString('utf8')) as StripeEvent;
    if (!/^evt_[A-Za-z0-9_]{1,240}$/.test(event?.id) || typeof event.type !== 'string' || event.type.length > 100) {
      throw new BadRequestException('Invalid Stripe event');
    }
    return event;
  }

  retrieve(id: string): Promise<StripeSession> {
    if (!/^cs_(test|live)_[A-Za-z0-9_]{1,240}$/.test(id)) throw new BadRequestException('Invalid Checkout Session');
    return this.call('/checkout/sessions/' + id);
  }

  expire(id: string): Promise<StripeSession> {
    if (!/^cs_(test|live)_[A-Za-z0-9_]{1,240}$/.test(id)) throw new BadRequestException('Invalid Checkout Session');
    return this.call('/checkout/sessions/' + id + '/expire', new URLSearchParams(),
      'hyper-core-cancel-' + createHash('sha256').update(id).digest('hex'));
  }

  create(input: { bookingId: string; paymentId: string; bookingNumber: string; token: string; amount: number;
    expiresAt: number; channel: 'public' | 'kiosk' }): Promise<StripeSession> {
    const configured = input.channel === 'kiosk' ? this.options.kioskReturnUrl : this.options.returnUrl;
    if (!configured) throw new ServiceUnavailableException('Checkout return URL is unavailable');
    const resultUrl = (result: string) => {
      const url = new URL(configured);
      url.searchParams.set('checkout', result);
      if (input.channel === 'public') url.searchParams.set('booking', input.bookingId);
      return url.toString();
    };
    const body = new URLSearchParams({
      mode: 'payment', 'payment_method_types[0]': 'card', expires_at: String(input.expiresAt),
      success_url: resultUrl('success'), cancel_url: resultUrl('cancel'),
      client_reference_id: input.bookingNumber, 'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': this.options.currency,
      'line_items[0][price_data][unit_amount]': String(input.amount),
      'line_items[0][price_data][product_data][name]': this.options.description,
      'metadata[hyper_core_attempt]': input.token,
      'metadata[booking_id]': input.bookingId, 'metadata[payment_id]': input.paymentId,
      'metadata[channel]': input.channel,
    });
    return this.call('/checkout/sessions', body, 'hyper-core-' + input.token);
  }

  private async call(path: string, body?: URLSearchParams, key?: string): Promise<StripeSession> {
    if (!this.options.enabled) throw new ServiceUnavailableException('Card checkout is unavailable');
    try {
      const response = await fetch('https://api.stripe.com/v1' + path, {
        method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + this.options.key, ...(key ? { 'Idempotency-Key': key } : {}) },
      });
      if (response.ok) return await response.json() as StripeSession;
      await response.body?.cancel();
    } catch { /* Keep provider errors and credentials out of API responses. */ }
    throw new ServiceUnavailableException('Stripe Checkout is temporarily unavailable');
  }
}
