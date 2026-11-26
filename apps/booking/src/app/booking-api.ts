import { emailErrorMessage } from '@hyperlane-shuttle/shuttle-auth';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Page } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient } from '@hyperlane-shuttle/shuttle-auth';

export type LocationType = 'airport' | 'city';
export type PaymentMethod = 'card' | 'manual' | 'free';
export interface Place { id: string; name: string; type: LocationType }
export interface Stop { id: string; name: string; point_type: LocationType; location_id: string | null; is_default: boolean }
export interface Departure { id: string; departure_time: string; remaining_seats: number | null; estimated_departure_at?: string | null; fare_cents: number }
export interface StopChoice {
  pointId?: string;
  address?: { addressLine1: string; city: string; province: 'BC'; postalCode?: string };
}
export interface QuoteInput {
  serviceMode: 'shuttle';
  passengerCount: number;
  promoCode?: string;
  tripId: string;
  pickup: StopChoice;
  dropoff: StopChoice;
}
export interface Quote {
  subtotalCents: number;
  customFeeCents: number;
  discountCents: number;
  gstCents: number;
  totalCents: number;
  passengerTotal: number;
  promoCode: string | null;
}
export interface Traveller { fullName: string; phone?: string; email?: string }
export interface BookingDetail {
  id: string;
  bookingNumber: string;
  status: string;
  paymentStatus?: string;
  revision: number;
  serviceMode: string;
  from_type: LocationType;
  from_location_id: string;
  to_type: LocationType;
  to_location_id: string;
  cityId: string | null;
  direction: string | null;
  tripId: string | null;
  tripDate: string | null;
  pickupPointId: string | null;
  dropoffPointId: string | null;
  pickupAddressId: string | null;
  dropoffAddressId: string | null;
  pickupName: string | null;
  dropoffName: string | null;
}
export interface CreateBooking extends QuoteInput {
  booker: { name: string; email: string; phone: string; notes: string };
  travellers: Traveller[];
  childSafetyAgreed: boolean;
  paymentMethod: 'card' | 'free';
  quotedTotalCents: number;
}
export interface BookingResult {
  id: string;
  totalCents?: number;
  bookingNumber: string;
  status: string;
  paymentMethod: PaymentMethod;
  paymentStatus?: string;
  checkoutUrl?: string;
}
export interface BookingOptions { bookingEnabled: boolean; cardEnabled: boolean }

@Injectable({ providedIn: 'root' })
export class BookingApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(ShuttleAuthClient);

  async list<T>(path: string, filters: Record<string, string> = {}) {
    const items: T[] = [];
    let page = 1;
    while (true) {
      const result = await firstValueFrom(this.http.get<Page<T>>(this.auth.url(path), {
        params: { ...filters, page, pageSize: 100 },
      }));
      items.push(...result.items);
      if (items.length >= result.total || result.items.length === 0) return items;
      page++;
    }
  }

  options() {
    return firstValueFrom(this.http.get<BookingOptions>(this.auth.url('/catalog/booking-options')));
  }

  detail(id: string) {
    return firstValueFrom(this.http.get<BookingDetail>(
      this.auth.url('/bookings/' + encodeURIComponent(id)), { withCredentials: true },
    ));
  }

  reschedule(id: string, input: { revision: number; tripId: string; pickup?: StopChoice; dropoff?: StopChoice }) {
    return this.auth.write<{ id: string; revision: number }>(
      '/bookings/' + encodeURIComponent(id) + '/reschedule', input, 'POST',
    );
  }

  cancel(id: string, revision: number, reason: string) {
    return this.auth.write<{ id: string; status: 'cancelled'; revision: number; refundReviewRequired: boolean }>(
      '/bookings/' + encodeURIComponent(id) + '/cancel',
      { revision, ...(reason.trim() ? { reason: reason.trim() } : {}) }, 'POST',
    );
  }

  quote(input: QuoteInput, guest = false) {
    return this.auth.write<Quote>((guest ? '/guest' : '') + '/bookings/quote', input, 'POST');
  }

  create(input: CreateBooking, key: string, guest = false) {
    return this.auth.write<BookingResult>((guest ? '/guest' : '') + '/bookings', input, 'POST', { 'Idempotency-Key': key });
  }

  checkout(id: string, start: boolean, guest = false) {
    const action = start ? 'checkout' : 'checkout/reconcile';
    return this.auth.write<BookingResult>((guest ? '/guest' : '') + '/bookings/' + encodeURIComponent(id) + '/' + action, {}, 'POST');
  }
}

export function bookingError(error: unknown, fallback: string): string[] {
  const emailMessage = emailErrorMessage(error);
  if (emailMessage) return [emailMessage];
  if (!(error instanceof HttpErrorResponse) || error.status >= 500 || !error.status) return [fallback];
  const message: unknown = error.error?.message;
  if (Array.isArray(message)) return message.filter((item): item is string => typeof item === 'string');
  return [typeof message === 'string' ? message : fallback];
}
