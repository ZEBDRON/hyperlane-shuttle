import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DOCUMENT, Injectable, InjectionToken, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { AccountProfile, AuthSession, Page, UserRole } from '@hyperlane-shuttle/api-contracts';

export const HYPER_CORE_API_BASE = new InjectionToken<string>('HyperCore API base URL', {
  providedIn: 'root',
  factory: () => {
    const document = inject(DOCUMENT);
    const configured = document.querySelector<HTMLMetaElement>('meta[name="hyper-core-api-origin"]')?.content;
    const url = new URL(configured ?? 'http://localhost:3000');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) {
      throw new Error('hyper-core-api-origin must be an HTTP(S) origin');
    }
    return url.origin + '/api/v1';
  },
});

interface BookingSummary {
  id: string;
  bookingNumber: string;
  status: string;
  paymentStatus?: string;
}

@Injectable({ providedIn: 'root' })
export class ShuttleAuthClient {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(HYPER_CORE_API_BASE);
  private readonly options = { withCredentials: true };
  private csrfToken?: string;

  url(path: string) {
    return this.apiBase + path;
  }

  me() {
    return firstValueFrom(this.http.get<AccountProfile>(this.url('/auth/me'), this.options));
  }

  bookings() {
    return firstValueFrom(this.http.get<Page<BookingSummary>>(this.url('/bookings'), this.options));
  }

  mutate<T>(path: string, body: unknown, method: 'POST' | 'PUT' = 'POST') {
    return this.write<T>('/auth/' + path, body, method);
  }

  checkout(id: string, start: boolean) {
    return this.write<{ checkoutUrl?: string; paymentStatus: string }>(
      '/bookings/' + encodeURIComponent(id) + '/checkout' + (start ? '' : '/reconcile'), {}, 'POST',
    );
  }

  async write<T>(path: string, body: unknown, method: 'POST' | 'PUT', headers: Record<string, string> = {}): Promise<T> {
    this.csrfToken ??= (await firstValueFrom(this.http.get<{ csrfToken: string }>(this.url('/auth/csrf'), this.options))).csrfToken;
    try {
      return await firstValueFrom(this.http.request<T>(method, this.url(path), {
        ...this.options, body, headers: { ...headers, 'X-CSRF-Token': this.csrfToken },
      }));
    } catch (error) {
      this.csrfToken = undefined;
      throw error;
    }
  }

  async authenticate(path: 'login' | 'otp/verify' | 'me/password', body: unknown) {
    const session = await this.mutate<AuthSession>(path, body, path === 'me/password' ? 'PUT' : 'POST');
    this.csrfToken = session.csrfToken;
    return session.profile;
  }

  async logout() {
    await this.mutate('logout', {});
    this.csrfToken = undefined;
  }
}

@Component({
  selector: 'shuttle-auth-page',
  standalone: true,
  imports: [FormsModule],
  template: `
    <main>
      @if (!checkoutSignIn()) { <h1>Hyperlane Shuttle</h1> }
      @if (profile(); as account) {
        <h2>Welcome, {{ account.fullName }}</h2>
        <button type="button" (click)="logout()" [disabled]="busy()">Sign out</button>
        <h2>Bookings</h2>
        <ul>
          @for (booking of bookings(); track booking.id) {
            <li>
              {{ booking.bookingNumber }} · {{ booking.status }}
              @if (allowRegistration && booking.status === 'pending_payment') {
                <button type="button" [disabled]="busy()" (click)="pay(booking.id)">Continue payment</button>
              }
              @if (booking.paymentStatus === 'paid') {
                <a [href]="receiptUrl(booking.id)">PDF receipt</a>
              }
            </li>
          } @empty {
            <li>No bookings to display.</li>
          }
        </ul>
      } @else {
        <h2>{{ mode() === 'register' ? 'Create an account' : 'Sign in' }}</h2>
        <div>
          <button type="button" (click)="select('password')" [disabled]="busy()">Password</button>
          <button type="button" (click)="select('otp')" [disabled]="busy()">One-time code</button>
          @if (allowRegistration) {
            <button type="button" (click)="select('register')" [disabled]="busy()">Create account</button>
          }
        </div>
        <form (ngSubmit)="submit()">
          @if (mode() === 'otp') {
            @if (challengeId) {
              <label>Verification code <input name="code" [(ngModel)]="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>
              <button type="button" (click)="select('otp')" [disabled]="busy()">Request another code</button>
            } @else {
              <label>Send code by
                <select name="channel" [(ngModel)]="channel">
                  <option value="email">Email</option>
                  <option value="phone">SMS</option>
                </select>
              </label>
              <label>{{ channel === 'email' ? 'Email address' : 'Phone number' }}
                <input name="identifier" [(ngModel)]="identifier" [type]="channel === 'email' ? 'email' : 'tel'" required>
              </label>
            }
          } @else {
            @if (mode() === 'register') {
              <label>Full name <input name="fullName" [(ngModel)]="fullName" autocomplete="name" required></label>
              <label>Phone <input name="phone" [(ngModel)]="phone" type="tel" autocomplete="tel" required></label>
            }
            <label>Email <input name="email" [(ngModel)]="email" type="email" autocomplete="username" required></label>
            <label>Password <input name="password" [(ngModel)]="password" type="password"
              [attr.autocomplete]="mode() === 'register' ? 'new-password' : 'current-password'" required></label>
          }
          <button type="submit" [disabled]="busy()">
            {{ mode() === 'register' ? 'Create account' : mode() === 'otp' && !challengeId ? 'Send code' : 'Sign in' }}
          </button>
        </form>
      }
      @if (message()) { <p role="status">{{ message() }}</p> }
    </main>
  `,
  styles: [`main { max-width: 32rem; margin: 2rem auto; padding: 1rem; } form, label { display: grid; gap: .5rem; margin: .75rem 0; } button { margin-right: .4rem; }`],
})
export class ShuttleAuthPage implements OnInit {
  private readonly client = inject(ShuttleAuthClient);
  private readonly route = inject(ActivatedRoute);
  private readonly data = this.route.snapshot.data;
  private handledReturn = false;
  readonly checkoutSignIn = input(false);
  readonly signedIn = output<AccountProfile>();
  get allowRegistration() { return this.checkoutSignIn() || this.data['register'] === true; }
  readonly profile = signal<AccountProfile | null>(null);
  readonly bookings = signal<BookingSummary[]>([]);
  readonly message = signal('');
  readonly busy = signal(false);
  readonly mode = signal<'password' | 'otp' | 'register'>('password');
  channel: 'email' | 'phone' = 'email';
  challengeId = '';
  code = '';
  identifier = '';
  email = '';
  password = '';
  fullName = '';
  phone = '';

  async ngOnInit() {
    this.busy.set(true);
    try {
      const account = await this.client.me();
      await this.show(account);
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401)) this.message.set('Could not load your session.');
    } finally {
      this.busy.set(false);
    }
  }

  select(mode: 'password' | 'otp' | 'register') {
    this.mode.set(mode);
    this.challengeId = this.code = this.password = '';
    this.message.set('');
  }

  async submit() {
    this.busy.set(true);
    this.message.set('');
    try {
      if (this.mode() === 'register') {
        await this.client.mutate('register', { email: this.email, password: this.password, fullName: this.fullName, phone: this.phone });
        this.select('password');
        this.message.set('Account created. Sign in to continue.');
      } else if (this.mode() === 'otp' && !this.challengeId) {
        const response = await this.client.mutate<{ challengeId: string }>('otp/request', { channel: this.channel, identifier: this.identifier });
        this.challengeId = response.challengeId;
        this.message.set('If the account is eligible, a code will arrive shortly.');
      } else {
        const account = this.mode() === 'otp'
          ? await this.client.authenticate('otp/verify', { challengeId: this.challengeId, code: this.code })
          : await this.client.authenticate('login', { email: this.email, password: this.password });
        this.password = this.code = '';
        await this.show(account);
      }
    } catch (error) {
      this.message.set(error instanceof HttpErrorResponse && error.status === 429 ? 'Too many attempts. Try again later.' :
        'The request could not be completed. Check your details and try again.');
    } finally {
      this.busy.set(false);
    }
  }

  async logout() {
    this.busy.set(true);
    try {
      await this.client.logout();
      this.profile.set(null);
      this.bookings.set([]);
      this.select('password');
    } catch {
      this.message.set('Could not sign out. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  receiptUrl(id: string) {
    return this.client.url('/bookings/' + encodeURIComponent(id) + '/receipt.pdf');
  }

  async pay(id: string) {
    this.busy.set(true);
    this.message.set('');
    try {
      const result = await this.client.checkout(id, true);
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        this.bookings.set((await this.client.bookings()).items);
        this.message.set(result.paymentStatus === 'paid' ? 'Payment verified.' : 'No open checkout is available.');
      }
    } catch {
      this.message.set('Checkout is unavailable. Try again or contact dispatch.');
    } finally {
      this.busy.set(false);
    }
  }

  private async show(account: AccountProfile) {
    const roles: UserRole[] = this.checkoutSignIn() ? ['customer', 'hotel', 'corporate'] : this.data['roles'];
    if (!roles.includes(account.role)) {
      this.profile.set(null);
      this.message.set('This account does not have access to this app.');
      return;
    }
    if (this.checkoutSignIn()) {
      this.signedIn.emit(account);
      return;
    }
    this.profile.set(account);
    const booking = this.route.snapshot.queryParamMap.get('booking');
    const returned = this.route.snapshot.queryParamMap.get('checkout');
    if (this.allowRegistration && !this.handledReturn && booking && /^[1-9]\d{0,9}$/.test(booking) &&
        (returned === 'success' || returned === 'cancel')) {
      this.handledReturn = true;
      try {
        const payment = await this.client.checkout(booking, false);
        this.message.set(payment.paymentStatus === 'paid' ? 'Payment verified.' : 'Payment has not been verified. You can resume an open checkout.');
      } catch {
        this.message.set('Payment could not be verified yet. Check your booking or contact dispatch.');
      }
    }
    this.bookings.set((await this.client.bookings()).items);
  }
}
