import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, OnInit, afterRenderEffect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient, ShuttlePhoneInput } from '@hyperlane-shuttle/shuttle-auth';

type Bookings = Awaited<ReturnType<ShuttleAuthClient['bookings']>>['items'];
type PendingLogin = { challengeId: string; identifier: string };
const pendingKey = 'hyperlane.pending-login';

@Component({
  selector: 'app-account-page',
  imports: [FormsModule, RouterLink, ShuttlePhoneInput],
  templateUrl: './account-page.html',
  styleUrl: './account-page.scss',
})
export class AccountPage implements OnInit {
  private readonly auth = inject(ShuttleAuthClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly primaryInput = viewChild<ElementRef<HTMLInputElement>>('primaryInput');
  readonly profile = signal<AccountProfile | null>(null);
  readonly bookings = signal<Bookings>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly registering = signal(this.route.snapshot.data['register'] === true);
  readonly pending = signal<PendingLogin | null>(null);
  readonly message = signal('');
  readonly error = signal('');
  identifier = '';
  code = '';
  fullName = '';
  email = '';

  constructor() {
    afterRenderEffect(() => this.primaryInput()?.nativeElement.focus());
  }

  async ngOnInit() {
    this.restorePending();
    try {
      const profile = await this.auth.me();
      await this.showAccount(profile);
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401)) {
        this.error.set('We could not load your session. Please refresh to try again.');
      }
    } finally {
      this.loading.set(false);
    }
  }

  get phoneHint() {
    return this.pending()?.identifier.replace(/\D/g, '').slice(-4) ?? '';
  }

  async requestCode() {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      const identifier = this.pending()?.identifier ?? this.identifier.trim();
      const response = await this.auth.mutate<{ challengeId: string }>('otp/request', { channel: 'phone', identifier });
      this.savePending({ challengeId: response.challengeId, identifier });
      this.code = '';
      this.message.set('If an active account matches, a 6-digit login code will arrive on your phone shortly.');
    } catch (error) {
      this.error.set(this.requestError(error, 'We could not send a login code right now. Please try again in a moment.'));
    } finally {
      this.busy.set(false);
    }
  }

  async verifyCode() {
    const pending = this.pending();
    if (this.busy() || !pending || !/^\d{6}$/.test(this.code)) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      const profile = await this.auth.authenticate('otp/verify', {
        challengeId: pending.challengeId, code: this.code,
      });
      await this.showAccount(profile);
    } catch (error) {
      this.error.set(this.requestError(error, error instanceof HttpErrorResponse && error.status === 401
        ? 'Incorrect or expired verification code. Try again or send a new code.'
        : 'We could not verify your code. Please try again.'));
    } finally {
      this.busy.set(false);
    }
  }

  async register() {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      const identifier = this.identifier.trim();
      const response = await this.auth.mutate<{ challengeId: string }>('register/customer', {
        fullName: this.fullName.trim(), email: this.email.trim(), phone: identifier,
      });
      this.savePending({ challengeId: response.challengeId, identifier });
      this.registering.set(false);
      this.message.set('Account created. Enter the 6-digit code sent to your phone to sign in.');
    } catch (error) {
      this.error.set(this.requestError(error, error instanceof HttpErrorResponse && error.status === 409
        ? 'An account already exists with these details. Return to sign in to request a code.'
        : 'We could not finish creating your account. Try signing in with your phone number, or try again.'));
    } finally {
      this.busy.set(false);
    }
  }

  changePhone() {
    if (this.busy()) return;
    this.savePending(null);
    this.code = '';
    this.clearMessages();
  }

  async logout() {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      await this.auth.logout();
      this.profile.set(null);
      this.bookings.set([]);
      this.savePending(null);
      this.code = this.identifier = this.email = this.fullName = '';
      this.registering.set(false);
      await this.router.navigate(['/account'], { replaceUrl: true });
      this.message.set('You have been signed out.');
    } catch {
      this.error.set('We could not sign you out. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }

  async loadBookings() {
    try {
      this.bookings.set((await this.auth.bookings()).items);
    } catch {
      this.error.set('Your account is signed in, but we could not load your bookings. Please try again.');
    }
  }

  async retryBookings() {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    await this.loadBookings();
    this.busy.set(false);
  }

  async pay(id: string) {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      const result = await this.auth.checkout(id, true);
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        this.message.set(result.paymentStatus === 'paid' ? 'Payment verified.' : 'No open checkout is available. Contact dispatch for help.');
        await this.loadBookings();
      }
    } catch {
      this.error.set('Checkout is unavailable. Please try again or contact dispatch.');
    } finally {
      this.busy.set(false);
    }
  }

  receiptUrl(id: string) {
    return this.auth.url('/bookings/' + encodeURIComponent(id) + '/receipt.pdf');
  }

  statusLabel(status: string) {
    return status.replace(/_/g, ' ');
  }

  private async showAccount(profile: AccountProfile) {
    if (!['customer', 'hotel', 'corporate'].includes(profile.role)) {
      this.error.set('This account does not have access to the passenger app.');
      // Offer sign-out so a different passenger account can be used.
      this.profile.set(profile);
      this.savePending(null);
      return;
    }
    this.profile.set(profile);
    this.savePending(null);
    this.code = '';
    const booking = this.route.snapshot.queryParamMap.get('booking');
    const returned = this.route.snapshot.queryParamMap.get('checkout');
    if (booking && /^[1-9]\d{0,9}$/.test(booking) && (returned === 'success' || returned === 'cancel')) {
      try {
        const result = await this.auth.checkout(booking, false);
        this.message.set(result.paymentStatus === 'paid' ? 'Payment verified.' : 'Payment has not been verified. You can resume an open checkout.');
      } catch {
        this.error.set('Payment could not be verified yet. Check your booking or contact dispatch.');
      }
    }
    await this.loadBookings();
  }

  get passengerAccount() {
    return ['customer', 'hotel', 'corporate'].includes(this.profile()?.role ?? '');
  }

  private requestError(error: unknown, fallback: string) {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 429) return 'Too many attempts. Please try again later.';
      if (error.status === 0) return 'We could not connect. Check your connection and try again.';
      if (error.status === 400) return 'Check your details. Use a 10-digit Canadian or US phone number, or include your international country code.';
    }
    return fallback;
  }

  private clearMessages() {
    this.message.set('');
    this.error.set('');
  }

  private savePending(pending: PendingLogin | null) {
    this.pending.set(pending);
    try {
      if (pending) sessionStorage.setItem(pendingKey, JSON.stringify(pending));
      else sessionStorage.removeItem(pendingKey);
    } catch { /* Login also works when browser storage is unavailable. */ }
  }

  private restorePending() {
    try {
      const pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null');
      if (pending && /^[a-f0-9]{32}$/.test(pending.challengeId) &&
          typeof pending.identifier === 'string' && pending.identifier.length <= 32) {
        this.pending.set(pending);
        this.identifier = pending.identifier;
        this.registering.set(false);
      }
    } catch { /* Start with the phone form if saved state is unavailable. */ }
  }
}
