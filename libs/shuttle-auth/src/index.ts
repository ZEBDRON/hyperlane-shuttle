export { ToastService } from './toast.service';
export { ToastHost } from './toast-host';
export { emailErrorMessage } from './email-errors';
import { emailErrorMessage } from './email-errors';
import { ToastService } from './toast.service';
export { ShuttlePhoneInput } from './phone-input';
import { ShuttlePhoneInput } from './phone-input';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import type { AccountProfile, UserRole } from '@hyperlane-shuttle/api-contracts';

import { type BookingSummary, ShuttleAuthClient } from './client';
export { HYPER_CORE_API_BASE, ShuttleAuthClient } from './client';

export function otpErrorMessage(error: unknown): string | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  const messages: Record<string, string> = {
    OTP_ACCOUNT_NOT_FOUND: 'No Account Found. Please create an account or use a different phone number.',
    OTP_ACCOUNT_INACTIVE: 'Your account is inactive. Please contact support.',
    OTP_ACCOUNT_AMBIGUOUS: 'Multiple accounts match these details. Please contact support.',
    OTP_ACCOUNT_CHANGED: 'Your account details changed. Please request a new code.',
    OTP_NOT_ALLOWED: 'This account requires a verified contact for code sign-in. Please sign in with your password.',
    OTP_DELIVERY_FAILED: 'We could not send your login code. Please try again or contact support.',
  };
  return Object.prototype.hasOwnProperty.call(messages, error.error?.code) ? messages[error.error.code] : undefined;
}

@Component({
  selector: 'shuttle-auth-page',
  standalone: true,
  imports: [FormsModule, ShuttlePhoneInput],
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
        <form #authForm="ngForm" (ngSubmit)="authForm.valid && submit()">
          @if (mode() === 'otp') {
            @if (challengeId) {
              <label>Verification code <input name="code" [(ngModel)]="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
              <button type="button" (click)="resendCode()" [disabled]="busy()">Send new code</button>
            } @else {
              <label>Send code by
                <select name="channel" [(ngModel)]="channel">
                  <option value="email">Email</option>
                  <option value="phone">SMS</option>
                </select>
              </label>
              <label>{{ channel === 'email' ? 'Email address' : 'Phone number' }}
                @if (channel === 'phone') {
                  <shuttle-phone-input name="identifier" [(ngModel)]="identifier" required />
                } @else {
                  <input name="identifier" [(ngModel)]="identifier" type="email" email required>
                }
              </label>
            }
          } @else {
            @if (mode() === 'register') {
              <label>Full name <input name="fullName" [(ngModel)]="fullName" autocomplete="name" required></label>
              <label>Phone <shuttle-phone-input name="phone" [(ngModel)]="phone" required /></label>
            }
            <label>Email <input name="email" [(ngModel)]="email" type="email" email autocomplete="username" required></label>
            <label>Password <input name="password" [(ngModel)]="password" type="password"
              [attr.autocomplete]="mode() === 'register' ? 'new-password' : 'current-password'" required></label>
          }
          <button type="submit" [disabled]="busy()">
            {{ mode() === 'register' ? 'Create account' : mode() === 'otp' && !challengeId ? 'Send code' : 'Sign in' }}
          </button>
        </form>
      }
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
  private readonly toast = inject(ToastService);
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
    if (this.checkoutSignIn()) {
      this.mode.set('otp');
      this.channel = 'phone';
    }
    this.busy.set(true);
    try {
      const account = await this.client.me();
      await this.show(account);
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401)) this.toast.error('Could not load your session.');
    } finally {
      this.busy.set(false);
    }
  }

  select(mode: 'password' | 'otp' | 'register') {
    this.mode.set(mode);
    this.challengeId = this.code = this.password = '';
    this.toast.clear();
  }

  async resendCode() {
    if (this.busy()) return;
    this.busy.set(true);
    this.toast.clear();
    try {
      const response = await this.client.mutate<{ challengeId: string }>('otp/request', {
        channel: this.channel, identifier: this.identifier,
      });
      this.challengeId = response.challengeId;
      this.code = '';
      this.toast.success('A fresh login code was sent.');
    } catch (error) {
      this.toast.error(emailErrorMessage(error) ?? otpErrorMessage(error) ?? (error instanceof HttpErrorResponse && error.status === 429
        ? 'Too many attempts. Try again later.' : 'Could not send a new code. Try again.'));
    } finally {
      this.busy.set(false);
    }
  }

  async submit() {
    if (this.busy()) return;
    this.busy.set(true);
    this.toast.clear();
    try {
      if (this.mode() === 'register') {
        await this.client.mutate('register', { email: this.email, password: this.password, fullName: this.fullName, phone: this.phone });
        this.select('password');
        this.toast.success('Account created. Sign in to continue.');
      } else if (this.mode() === 'otp' && !this.challengeId) {
        const response = await this.client.mutate<{ challengeId: string }>('otp/request', { channel: this.channel, identifier: this.identifier });
        this.challengeId = response.challengeId;
        this.toast.success('Your login code was sent.');
      } else {
        const account = this.mode() === 'otp'
          ? await this.client.authenticate('otp/verify', { challengeId: this.challengeId, code: this.code })
          : await this.client.authenticate('login', { email: this.email, password: this.password });
        this.password = this.code = '';
        await this.show(account);
      }
    } catch (error) {
      this.toast.error(emailErrorMessage(error) ?? otpErrorMessage(error) ?? (error instanceof HttpErrorResponse && error.status === 429 ? 'Too many attempts. Try again later.' :
        'The request could not be completed. Check your details and try again.'));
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
      this.toast.error('Could not sign out. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  receiptUrl(id: string) {
    return this.client.url('/bookings/' + encodeURIComponent(id) + '/receipt.pdf');
  }

  async pay(id: string) {
    this.busy.set(true);
    this.toast.clear();
    try {
      const result = await this.client.checkout(id, true);
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        this.bookings.set((await this.client.bookings()).items);
        if (result.paymentStatus === 'paid') this.toast.warning('This booking has already been paid.');
        else this.toast.warning('No open checkout is available.');
      }
    } catch (error) {
      this.toast.error(emailErrorMessage(error) ?? 'Checkout is unavailable. Try again or contact dispatch.');
    } finally {
      this.busy.set(false);
    }
  }

  private async show(account: AccountProfile) {
    const roles: UserRole[] = this.checkoutSignIn() ? ['customer', 'hotel', 'corporate'] : this.data['roles'];
    if (!roles.includes(account.role)) {
      this.profile.set(null);
      this.toast.error('This account does not have access to this app.');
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
        if (returned === 'success' && payment.paymentMethod === 'card' && payment.paymentStatus === 'paid') this.toast.success('Payment successful.');
        else if (payment.paymentStatus === 'paid') this.toast.warning('This booking has already been paid.');
        else this.toast.warning('Payment has not been verified. You can resume an open checkout.');
      } catch {
        this.toast.error('Payment could not be verified yet. Check your booking or contact dispatch.');
      }
    }
    this.bookings.set((await this.client.bookings()).items);
  }
}
