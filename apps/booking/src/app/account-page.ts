import { ProfileEditor } from './profile-editor';
import { SavedPassengers } from './saved-passengers';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, HostListener, OnInit, afterRenderEffect, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient, ShuttlePhoneInput, ToastService, otpErrorMessage } from '@hyperlane-shuttle/shuttle-auth';
import { BookingEditor } from './booking-editor';
import { BookingCancel } from './booking-cancel';
import { MobileNavigation } from './mobile-navigation';
import { HelpContent } from './help-content';
import { emailErrorMessage } from '@hyperlane-shuttle/shuttle-auth';

type Bookings = Awaited<ReturnType<ShuttleAuthClient['bookings']>>['items'];
type PendingLogin = { challengeId: string; identifier: string };
const pendingKey = 'hyperlane.pending-login';

@Component({
  selector: 'app-account-page',
  imports: [FormsModule, RouterLink, ShuttlePhoneInput, BookingEditor, BookingCancel, DatePipe, NgTemplateOutlet, ProfileEditor, SavedPassengers, MobileNavigation, HelpContent],
  templateUrl: './account-page.html',
  styleUrl: './account-page.scss',
})
export class AccountPage implements OnInit {
  private readonly auth = inject(ShuttleAuthClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly primaryInput = viewChild<ElementRef<HTMLInputElement>>('primaryInput');
  private readonly accountMenu = viewChild<ElementRef<HTMLElement>>('accountMenu');
  private readonly menuTrigger = viewChild<ElementRef<HTMLButtonElement>>('menuTrigger');
  readonly menuOpen = signal(false);
  readonly activeTab = signal<'bookings' | 'profile' | 'help' | 'passengers'>('bookings');
  readonly profile = signal<AccountProfile | null>(null);
  readonly bookings = signal<Bookings>([]);
  readonly bookingFilter = signal('all');
  readonly bookingsLoadError = signal(false);
  readonly bookingGroups = computed(() => {
    const bookings = this.bookings();
    return [
      { key: 'upcoming', label: 'Upcoming', title: 'Upcoming bookings', empty: 'No upcoming confirmed bookings.',
        items: bookings.filter(booking => !['pending_payment', 'pending_confirmation', 'completed', 'cancelled', 'rejected', 'no_show'].includes(booking.status)) },
      { key: 'pending', label: 'Pending', title: 'Awaiting payment or confirmation', empty: 'No pending booking requests.',
        items: bookings.filter(booking => ['pending_payment', 'pending_confirmation'].includes(booking.status)) },
      { key: 'completed', label: 'Completed', title: 'Completed bookings / receipts', empty: 'Completed trips and receipts will appear here.',
        items: bookings.filter(booking => booking.status === 'completed') },
      { key: 'cancelled', label: 'Cancelled', title: 'Cancelled bookings', empty: 'No cancelled bookings.',
        items: bookings.filter(booking => ['cancelled', 'rejected', 'no_show'].includes(booking.status)) },
    ];
  });
  readonly visibleBookingGroups = computed(() => this.bookingGroups().filter(group =>
    this.bookingFilter() === 'all' ? group.items.length > 0 : group.key === this.bookingFilter()));

  filterBookings(key: string) {
    if (this.busy()) return;
    this.bookingFilter.set(key);
    this.editingBookingId.set(null);
    this.cancellingBookingId.set(null);
  }
  readonly editingBookingId = signal<string | null>(null);
  readonly cancellingBookingId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly registering = signal(this.route.snapshot.data['register'] === true);
  readonly pending = signal<PendingLogin | null>(null);
  private readonly toast = inject(ToastService);
  identifier = '';
  code = '';
  fullName = '';
  email = '';

  constructor() {
    afterRenderEffect(() => this.primaryInput()?.nativeElement.focus());
    this.route.data.pipe(takeUntilDestroyed()).subscribe(data => {
      this.registering.set(data['register'] === true);
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const tab = params.get('tab');
      this.activeTab.set(tab === 'profile' || tab === 'help' || tab === 'passengers' ? tab : 'bookings');
      this.menuOpen.set(false);
    });
  }

  async ngOnInit() {
    const profile = this.route.snapshot.data['profile'] as AccountProfile | null;
    try {
      if (profile) await this.showAccount(profile);
      else this.restorePending();
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401)) {
        this.toast.error('We could not load your session. Please refresh to try again.');
      }
    } finally {
      this.loading.set(false);
    }
  }

  get phoneHint() {
    return this.pending()?.identifier.replace(/\D/g, '').slice(-4) ?? '';
  }

  @HostListener('document:click', ['$event'])
  closeMenuOutside(event: MouseEvent) {
    if (this.menuOpen() && !this.accountMenu()?.nativeElement.contains(event.target as Node)) {
      this.menuOpen.set(false);
    }
  }

  closeMenu() {
    this.menuOpen.set(false);
    this.menuTrigger()?.nativeElement.focus();
  }

  selectTab(tab: 'bookings' | 'profile' | 'help' | 'passengers') {
    if (this.busy()) return;
    this.activeTab.set(tab);
    this.closeMenu();
    if (tab === 'help') {
      void this.router.navigate(['/help']);
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: { tab }, queryParamsHandling: 'merge',
    });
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
      this.toast.success('Your login code was sent. Enter the 6-digit code from your text message.');
    } catch (error) {
      this.toast.error(this.requestError(error, 'We could not send a login code right now. Please try again in a moment.'));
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
      this.toast.error(this.requestError(error, error instanceof HttpErrorResponse && error.status === 401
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
      this.toast.success('Account created. Enter the 6-digit code sent to your phone to sign in.');
    } catch (error) {
      this.toast.error(this.requestError(error, error instanceof HttpErrorResponse && error.status === 409
        ? 'An account already exists with these details. Return to sign in to request a code.'
        : 'We could not finish creating your account. Try signing in with your phone number, or try again.'));
    } finally {
      this.busy.set(false);
    }
  }

  async changePhone() {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      await this.auth.mutate('otp/cancel', {});
      this.savePending(null);
      this.code = '';
    } catch (error) {
      this.toast.error(this.requestError(error, 'We could not reset sign-in. Please try again.'));
    } finally {
      this.busy.set(false);
    }
  }

  async logout() {
    if (this.busy()) return;
    this.busy.set(true);
    this.menuOpen.set(false);
    this.clearMessages();
    try {
      await this.auth.logout();
      this.profile.set(null);
      this.bookings.set([]);
      this.savePending(null);
      this.code = this.identifier = this.email = this.fullName = '';
      this.registering.set(false);
      await this.router.navigate(['/login'], { replaceUrl: true });
      this.toast.success('You have been signed out.');
    } catch {
      this.toast.error('We could not sign you out. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }

  async loadBookings() {
    this.bookingsLoadError.set(false);
    try {
      const bookings: Bookings = [];
      let page = 1;
      while (true) {
        const result = await this.auth.bookings(page);
        bookings.push(...result.items);
        if (!result.items.length || bookings.length >= result.total) break;
        page++;
      }
      this.bookings.set(bookings);
    } catch (error) {
      this.bookingsLoadError.set(true);
      if (error instanceof HttpErrorResponse && error.status === 401) {
        await this.router.navigate(['/login'], { replaceUrl: true, queryParams: this.route.snapshot.queryParams });
      } else {
        this.toast.error('Your account is signed in, but we could not load your bookings. Please try again.');
      }
    }
  }

  async retryBookings() {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    await this.loadBookings();
    this.busy.set(false);
  }

  async bookingSaved() {
    this.editingBookingId.set(null);
    this.cancellingBookingId.set(null);
    this.busy.set(true);
    try { await this.loadBookings(); }
    finally { this.busy.set(false); }
  }

  modifyBooking(id: string) {
    if (this.busy()) return;
    this.cancellingBookingId.set(null);
    this.editingBookingId.set(this.editingBookingId() === id ? null : id);
  }

  requestCancellation(id: string) {
    if (this.busy()) return;
    this.editingBookingId.set(null);
    this.cancellingBookingId.set(this.cancellingBookingId() === id ? null : id);
  }

  async pay(id: string) {
    if (this.busy()) return;
    this.busy.set(true);
    this.clearMessages();
    try {
      const result = await this.auth.checkout(id, true);
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        if (result.paymentStatus === 'paid') this.toast.warning('This booking has already been paid.');
        else this.toast.warning('No open checkout is available. Contact dispatch for help.');
        await this.loadBookings();
      }
    } catch (error) {
      this.toast.error(emailErrorMessage(error) ?? 'Checkout is unavailable. Please try again or contact dispatch.');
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
    if (this.route.snapshot.data['publicAuth'] === true) {
      this.savePending(null);
      this.code = '';
      await this.router.navigate(['/account'], {
        replaceUrl: true, queryParams: this.route.snapshot.queryParams,
      });
      return;
    }
    if (!['customer', 'hotel', 'corporate'].includes(profile.role)) {
      this.toast.error('This account does not have access to the passenger app.');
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
        if (returned === 'success' && result.paymentMethod === 'card' && result.paymentStatus === 'paid') this.toast.success('Payment successful.');
        else if (result.paymentStatus === 'paid') this.toast.warning('This booking has already been paid.');
        else this.toast.warning('Payment has not been verified. You can resume an open checkout.');
      } catch {
        this.toast.error('Payment could not be verified yet. Check your booking or contact dispatch.');
      }
    }
    await this.loadBookings();
  }

  get passengerAccount() {
    return ['customer', 'hotel', 'corporate'].includes(this.profile()?.role ?? '');
  }

  private requestError(error: unknown, fallback: string) {
    const emailMessage = emailErrorMessage(error);
    if (emailMessage) return emailMessage;
    if (error instanceof HttpErrorResponse) {
      const otpMessage = otpErrorMessage(error);
      if (otpMessage) return otpMessage;
      if (error.status === 403) return 'Your sign-in session could not be verified. Refresh this page and try again.';
      if (error.status === 429) return 'Too many attempts. Please try again later.';
      if (error.status === 0) return 'We could not connect. Check your connection and try again.';
      if (error.status === 400) return 'Check your details. Use a 10-digit Canadian or US phone number, or include your international country code.';
    }
    return fallback;
  }

  private clearMessages() {
    this.toast.clear();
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
