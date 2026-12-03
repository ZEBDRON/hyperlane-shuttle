import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, InjectionToken } from '@angular/core';
import type { AccountProfile, AuthSession, Page } from '@hyperlane-shuttle/api-contracts';
import { firstValueFrom } from 'rxjs';

export const HYPER_CORE_API_BASE = new InjectionToken<string>('HyperCore API base URL');

export interface BookingSummary {
  id: string;
  bookingNumber: string;
  status: string;
  paymentStatus?: string;
  tripDate?: string | null;
  departureTime?: string | null;
  passengerTotal?: number;
  serviceMode?: string;
}

@Injectable({ providedIn: 'root' })
export class ShuttleAuthClient {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(HYPER_CORE_API_BASE);
  private readonly options = { withCredentials: true };
  private csrfToken?: string;
  private csrfRequest?: Promise<string>;

  url(path: string) {
    return this.apiBase + path;
  }

  me() {
    return firstValueFrom(this.http.get<AccountProfile>(this.url('/auth/me'), this.options));
  }

  bookings(page = 1) {
    return firstValueFrom(this.http.get<Page<BookingSummary>>(this.url('/bookings'), {
      ...this.options, params: { page, pageSize: 100 },
    }));
  }

  mutate<T>(path: string, body: unknown, method: 'POST' | 'PUT' = 'POST') {
    return this.write<T>('/auth/' + path, body, method);
  }

  checkout(id: string, start: boolean) {
    return this.write<{ checkoutUrl?: string; paymentStatus: string; paymentMethod: string }>(
      '/bookings/' + encodeURIComponent(id) + '/checkout' + (start ? '' : '/reconcile'), {}, 'POST',
    );
  }

  async write<T>(path: string, body: unknown, method: 'POST' | 'PUT' | 'PATCH', headers: Record<string, string> = {}): Promise<T> {
    const send = async () => {
      const token = await this.getCsrfToken();
      return firstValueFrom(this.http.request<T>(method, this.url(path), {
        ...this.options, body, headers: { ...headers, 'X-CSRF-Token': token },
      }));
    };
    try {
      return await send();
    } catch (error) {
      this.csrfToken = undefined;
      // This code is returned only by middleware before the action executes.
      // Retry once after refreshing an expired or rotated session token.
      if (error instanceof HttpErrorResponse && error.status === 403 && error.error?.code === 'CSRF_INVALID') {
        return send();
      }
      throw error;
    }
  }

  private async getCsrfToken(): Promise<string> {
    if (this.csrfToken) return this.csrfToken;
    // Share bootstrap across concurrent writes so a new browser session is created once.
    this.csrfRequest ??= firstValueFrom(this.http.get<{ csrfToken: string }>(this.url('/auth/csrf'), this.options))
      .then(response => {
        this.csrfToken = response.csrfToken;
        return response.csrfToken;
      });
    try {
      return await this.csrfRequest;
    } finally {
      this.csrfRequest = undefined;
    }
  }

  async authenticate(path: 'login' | 'otp/verify' | 'driver/otp/verify' | 'me/password', body: unknown) {
    const session = await this.mutate<AuthSession>(path, body, path === 'me/password' ? 'PUT' : 'POST');
    this.csrfToken = session.csrfToken;
    return session.profile;
  }

  async logout() {
    await this.mutate('logout', {});
    this.csrfToken = undefined;
  }
}
