import { CurrencyPipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { PassengerSafetyDialog } from './passenger-safety-dialog';
import { MobileNavigation } from './mobile-navigation';
import { AddressSearch } from './address-search';
import { ShuttleAuthClient, ShuttleAuthPage, ShuttlePhoneInput, ToastService } from '@hyperlane-shuttle/shuttle-auth';
import {
  BookingApi, BookingOptions, BookingResult, CreateBooking, Departure, Place, Quote, QuoteInput,
  Stop, StopChoice, bookingError,
} from './booking-api';

const serviceClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const localNow = () => serviceClock.format(new Date()).replace(' ', 'T');
const text = (max: number) => [Validators.required, Validators.pattern(/\S/), Validators.maxLength(max)];
const phone = [Validators.pattern(/^(?=(?:.*\d){7})[+0-9() .-]+$/), Validators.maxLength(50)];
const parsePhone = (value: string) => parsePhoneNumberFromString(value, { defaultCountry: 'CA', extract: false });
const bookerPhone = [...phone, (control: AbstractControl) =>
  !control.value || parsePhone(control.value)?.isValid() ? null : { phoneCountry: true }];
const postalCode = Validators.pattern(/^[a-z]\d[a-z] ?\d[a-z]\d$/i);
const promoCode = Validators.pattern(/^[a-z0-9_-]{1,80}$/i);
const eligible = (account: AccountProfile) => ['customer', 'hotel', 'corporate'].includes(account.role);
const cityKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

interface Location { value: string; label: string; name: string }
type Side = 'pickup' | 'dropoff';

@Component({
  selector: 'app-booking-page',
  imports: [ReactiveFormsModule, CurrencyPipe, NgTemplateOutlet, RouterLink, ShuttleAuthPage, ShuttlePhoneInput, MobileNavigation, PassengerSafetyDialog, AddressSearch],
  templateUrl: './booking-page.html',
})
export class BookingPage implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly api = inject(BookingApi);
  private readonly auth = inject(ShuttleAuthClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly clock = localNow();
  protected readonly today = this.clock.slice(0, 10);
  protected readonly steps = ['Trip', 'User Details', 'Checkout'];
  protected readonly sides = [
    { key: 'pickup', label: 'Pickup' }, { key: 'dropoff', label: 'Drop-off' },
  ] as const;

  protected readonly trip = this.fb.group({
    from: ['', Validators.required],
    to: ['', Validators.required],
    date: ['', [Validators.required, Validators.pattern(/^\d{4}-\d{2}-\d{2}$/),
      (control: AbstractControl) => control.value < localNow().slice(0, 10) ? { past: true } : null]],
    tripId: ['', Validators.required],
    pickup: this.stopForm(),
    dropoff: this.stopForm(),
  });
  protected readonly passengers = this.fb.group({ passengerCount: [1, [Validators.required, Validators.min(1), Validators.max(100), Validators.pattern(/^\d+$/)]] });
  protected readonly booker = this.fb.group({
    name: ['', text(255)], email: ['', [Validators.required, Validators.email, Validators.maxLength(255)]],
    phone: ['', [Validators.required, ...bookerPhone]], notes: ['', Validators.maxLength(4096)],
  });
  protected readonly travellers = this.fb.array([this.travellerForm()]);
  protected readonly useBooker = this.fb.control(true);
  protected readonly promo = this.fb.control('', promoCode);
  protected readonly safety = this.fb.control(false);
  protected readonly childrenTravelling = this.fb.control(false);
  protected readonly safetyNotice = signal(false);
  protected readonly checkoutForm = this.fb.group({ promo: this.promo, safety: this.safety });
  protected readonly step = signal(0);
  protected readonly errors = signal<string[]>([]);
  protected readonly promoErrors = signal<string[]>([]);
  protected readonly scheduleError = signal<string[]>([]);
  protected readonly catalogError = signal<string[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadingTrips = signal(false);
  protected readonly busy = signal(false);
  protected readonly selectingAddress = signal(false);
  protected readonly quote = signal<Quote | null>(null);
  protected readonly options = signal<BookingOptions | null>(null);
  protected readonly account = signal<AccountProfile | null>(null);
  protected readonly trips = signal<Departure[]>([]);
  protected readonly result = signal<BookingResult | null>(null);
  protected readonly pending = signal<{ input: CreateBooking; key: string; accountId: string | null } | null>(null);
  protected readonly returnId = signal('');
  protected readonly returned = signal('');
  protected readonly paymentVerified = signal(false);
  protected readonly locations = signal<Location[]>([]);
  private readonly stops = signal<Stop[]>([]);
  private scheduleVersion = 0;
  private appliedPromo = '';

  constructor() {
    for (const errors of [this.errors, this.promoErrors, this.scheduleError, this.catalogError]) {
      effect(() => {
        const messages = errors();
        untracked(() => this.toast.error(messages.join('\n')));
      });
    }
    effect(() => {
      if (this.step() === 2 && this.options() && (!this.options()?.bookingEnabled || (this.quote() && !this.paymentAvailable))) {
        untracked(() => this.toast.warning('Online checkout is currently unavailable. Please contact dispatch.'));
      }
    });
  }

  async ngOnInit() {
    const params = this.route.snapshot.queryParamMap;
    const id = params.get('booking') ?? '';
    if (/^[1-9]\d{0,9}$/.test(id)) this.returnId.set(id);
    this.returned.set(params.get('checkout') ?? '');
    for (const { key } of this.sides) this.updateStop(key);
    if (!this.returnId()) void this.loadCatalog();
    try {
      const account = await this.auth.me();
      if (eligible(account)) this.applyAccount(account);
    } catch {
      // Guests can quote, book and pay without signing in.
    }
    if (this.returnId()) {
      this.loading.set(false);
      await this.checkout(false);
    }
  }

  protected async loadCatalog() {
    this.loading.set(true);
    this.catalogError.set([]);
    try {
      const [locations, stops, options] = await Promise.all([
        this.api.list<Place>('/catalog/locations'),
        this.api.list<Stop>('/catalog/stops'), this.api.options(),
      ]);
      this.locations.set(locations.map(place => ({ value: place.type + ':' + place.id, name: place.name, label: place.name })));
      this.stops.set(stops);
      this.options.set(options);
    } catch (error) {
      this.catalogError.set(bookingError(error, 'Booking options are temporarily unavailable. Please try again.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected get total() {
    return this.passengers.controls.passengerCount.value;
  }
  protected get needsSafety() { return this.childrenTravelling.value; }
  protected get selectedLocations() {
    const { from, to } = this.trip.getRawValue();
    const [fromType, fromId] = from.split(':');
    const [toType, toId] = to.split(':');
    if (!fromId || !toId || fromType === toType) return undefined;
    return {
      from_location_id: fromId, to_location_id: toId,
    };
  }
  protected get departure() { return this.trips().find(trip => trip.id === this.trip.controls.tripId.value); }
  protected get dateLabel() {
    const { date } = this.trip.getRawValue();
    return date + ' at ' + this.formatTime(this.departure?.departure_time ?? '');
  }
  protected get paymentAvailable() {
    if (!this.options()?.bookingEnabled) return false;
    if (this.quote()?.totalCents === 0) return true;
    return this.options()?.cardEnabled === true;
  }

  protected places(direction: 'from' | 'to') {
    const from = this.trip.controls.from.value;
    return this.locations().filter(place => direction === 'from' || !from ||
      place.value.split(':')[0] !== from.split(':')[0]);
  }

  protected location(value: string) { return this.locations().find(place => place.value === value); }

  protected points(side: Side) {
    const value = this.trip.controls[side === 'pickup' ? 'from' : 'to'].value;
    return this.stops().filter(stop => stop.point_type + ':' + stop.location_id === value);
  }

  protected canCustomize(side: Side) {
    const { from, to } = this.trip.getRawValue();
    const [selected, opposite] = side === 'pickup' ? [from, to] : [to, from];
    return selected.startsWith('city:') && opposite.startsWith('airport:') &&
      ['kitimat', 'prince rupert'].includes(cityKey(this.location(selected)?.name ?? ''));
  }

  protected stopLabel(side: Side) {
    const trip = this.trip.getRawValue();
    return trip[side].pointId === 'custom'
      ? [trip[side].addressLine1, trip[side].city, 'BC', trip[side].postalCode].filter(Boolean).join(', ')
      : this.points(side).find(point => point.id === trip[side].pointId)?.name;
  }

  protected statusLabel(value: string) { return value.replace(/_/g, ' '); }

  protected formatTime(value: string) {
    const [hour, minute] = value.split(':').map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
  }

  protected async changeLocations() {
    this.clearQuote();
    this.errors.set([]);
    if (!this.places('from').some(place => place.value === this.trip.controls.from.value)) this.trip.controls.from.reset();
    if (!this.places('to').some(place => place.value === this.trip.controls.to.value)) this.trip.controls.to.reset();
    for (const { key } of this.sides) {
      const points = this.points(key);
      this.trip.controls[key].reset({ pointId: points.find(point => point.is_default)?.id ?? '',
        city: this.location(this.trip.controls[key === 'pickup' ? 'from' : 'to'].value)?.name ?? '' });
      this.updateStop(key);
    }
    await this.loadTrips();
  }

  protected async loadTrips() {
    const version = ++this.scheduleVersion;
    const locations = this.selectedLocations;
    const { date, tripId } = this.trip.controls;
    this.clearQuote();
    tripId.reset();
    this.trips.set([]);
    this.loadingTrips.set(false);
    this.scheduleError.set([]);
    date.updateValueAndValidity();
    if (!locations || date.invalid) return;
    this.loadingTrips.set(true);
    try {
      const trips = await this.api.list<Departure>('/catalog/trips', { ...locations, trip_date: date.value });
      if (version === this.scheduleVersion) this.trips.set(trips);
    } catch (error) {
      if (version === this.scheduleVersion) this.scheduleError.set(bookingError(error, 'Could not load the schedule. Please try again.'));
    } finally {
      if (version === this.scheduleVersion) this.loadingTrips.set(false);
    }
  }

  private stopForm() {
    return this.fb.group({
      pointId: ['', Validators.required], addressLine1: ['', text(255)], city: ['', text(100)],
      postalCode: ['', postalCode],
    });
  }

  private travellerForm(requiredPhone = false) {
    return this.fb.group({
      fullName: ['', text(255)],
      phone: ['', requiredPhone ? [Validators.required, ...bookerPhone] : bookerPhone],
      email: ['', [Validators.email, Validators.maxLength(255)]],
    });
  }

  protected updateStop(side: Side) {
    const { pointId, addressLine1, city, postalCode } = this.trip.controls[side].controls;
    const selectedCity = this.stopCity(side);
    city.setValidators([...text(100), control => cityKey(control.value) === cityKey(selectedCity ?? '') ? null : { cityMismatch: true }]);
    for (const control of [addressLine1, city, postalCode]) {
      if (pointId.value === 'custom') control.enable();
      else control.disable();
    }
    this.clearQuote();
  }

  protected stopCity(side: Side) {
    return this.location(this.trip.controls[side === 'pickup' ? 'from' : 'to'].value)?.name ?? '';
  }

  protected addCustomAddress(side: Side) {
    if (!this.canCustomize(side)) return;
    this.trip.controls[side].controls.pointId.setValue('custom');
    this.updateStop(side);
    requestAnimationFrame(() => this.host.nativeElement
      .querySelector<HTMLInputElement>('#' + side + '-address-line-1')?.focus());
  }

  protected useSuggestedAddress(side: Side, address: { addressLine1: string; postalCode: string }) {
    const stop = this.trip.controls[side];
    if (stop.controls.pointId.value !== 'custom') return;
    stop.patchValue({ ...address, city: this.stopCity(side) });
    this.clearQuote();
  }

  protected adjust(change: number) {
    const control = this.passengers.controls.passengerCount;
    control.setValue(Math.max(1, Math.min(100, control.value + change)));
    this.clearQuote();
  }

  protected errorFor(control: AbstractControl) {
    if (!control.touched || !control.errors) return '';
    if (control.hasError('cityMismatch')) return 'Enter the city selected for this trip.';
    if (control.hasError('past')) return 'Choose a future date or departure.';
    if (control.hasError('required')) return 'This field is required.';
    if (control.hasError('email')) return 'Enter a valid email address.';
    if (control.hasError('phoneCountry') && !control.hasError('pattern')) return 'Select your country code and enter a valid phone number.';
    if (control.hasError('maxlength')) return 'This entry is too long.';
    return 'Check the format of this field.';
  }

  protected go(step: number) {
    this.errors.set([]);
    this.step.set(step);
    this.focusPanel();
  }

  private focusInvalid() {
    requestAnimationFrame(() => this.host.nativeElement
      .querySelector<HTMLElement>('[data-current-panel] :is(input, select, textarea).ng-invalid')?.focus());
  }

  private focusPanel() {
    requestAnimationFrame(() => {
      const panel = this.host.nativeElement.querySelector<HTMLElement>('[data-current-panel]');
      panel?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    });
  }

  protected async next() {
    this.errors.set([]);
    switch (this.step()) {
      case 0:
        if (this.selectingAddress()) return;
        this.trip.controls.date.updateValueAndValidity();
        this.trip.markAllAsTouched();
        const departure = this.departure;
        if (!this.selectedLocations || this.trip.invalid || !departure) {
          if (!departure) this.toast.warning('No trip selected.');
          this.focusInvalid();
          return;
        }
        this.passengers.markAllAsTouched();
        if (this.passengers.invalid || !Number.isInteger(this.total)) {
          this.errors.set(['Choose between 1 and 100 passengers.']);
          return;
        }
        while (this.travellers.length > this.total) this.travellers.removeAt(this.travellers.length - 1);
        while (this.travellers.length < this.total) {
          this.travellers.push(this.travellerForm(true));
        }
        this.syncTraveller();
        if (!(await this.refreshQuote())) return;
        this.go(1);
        break;
      case 1:
        this.syncTraveller();
        this.booker.markAllAsTouched();
        this.travellers.markAllAsTouched();
        if (this.booker.invalid || this.travellers.invalid) {
          this.focusInvalid();
          return;
        }
        this.safety.setValue(false);
        if (this.needsSafety) {
          this.safetyNotice.set(true);
          return;
        }
        await this.proceedToCheckout();
        break;
    }
  }

  protected async confirmPassengerSafety() {
    this.safety.setValue(true);
    this.safetyNotice.set(false);
    await this.proceedToCheckout();
  }

  private async proceedToCheckout() {
    this.go(2);
    if (!this.quote()) await this.refreshQuote();
  }

  protected syncTraveller() {
    if (this.useBooker.value) {
      this.travellers.at(0).patchValue({ fullName: this.booker.controls.name.value, phone: this.booker.controls.phone.value, email: this.booker.controls.email.value });
    }
  }

  private applyAccount(account: AccountProfile) {
    this.account.set(account);
    const details = { name: account.fullName, email: account.email, phone: account.phone ?? account.altPhone ?? '' };
    for (const key of ['name', 'email', 'phone'] as const) {
      const control = this.booker.controls[key];
      // Session restoration can finish after the user has started entering details.
      if (!control.dirty) control.setValue(details[key]);
    }
    this.syncTraveller();
  }

  protected async signedIn(account: AccountProfile) {
    this.applyAccount(account);
    if (this.returnId()) await this.checkout(false);
    else if (this.pending()) await this.create();
    else await this.refreshQuote();
  }

  private stopChoice(side: Side): StopChoice {
    const { pointId, addressLine1, city, postalCode } = this.trip.controls[side].getRawValue();
    return pointId === 'custom'
      ? { address: { addressLine1: addressLine1.trim(), city: city.trim(), province: 'BC', postalCode: postalCode.trim() || undefined } }
      : { pointId };
  }

  private quoteInput(code: string): QuoteInput {
    return {
      serviceMode: 'shuttle',
      ...this.passengers.getRawValue(),
      promoCode: code || undefined,
      tripId: this.trip.controls.tripId.value,
      pickup: this.stopChoice('pickup'),
      dropoff: this.stopChoice('dropoff'),
    };
  }

  protected clearQuote() {
    this.appliedPromo = '';
    this.quote.set(null);
    this.promoErrors.set([]);
  }

  protected async refreshQuote(apply = false) {
    const code = this.promo.value.trim().toUpperCase();
    if (this.busy()) return false;
    this.errors.set([]);
    this.promoErrors.set([]);
    this.promo.setValue(code);
    if (apply && this.promo.invalid) {
      this.promoErrors.set(['Enter a valid promo code using letters, numbers, hyphens or underscores.']);
      return false;
    }
    const requestedCode = apply ? code : this.appliedPromo;
    this.quote.set(null);
    this.busy.set(true);
    try {
      const quote = await this.api.quote(this.quoteInput(requestedCode), !this.account());
      this.appliedPromo = requestedCode;
      this.quote.set(quote);
      return true;
    } catch (error) {
      if (apply && requestedCode) this.promoErrors.set(bookingError(error, 'Could not apply this code. Please try again.'));
      else this.errors.set(bookingError(error, 'Could not verify the fare and availability. Please try again.'));
      this.checkSession(error);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected get promoNeedsApply() { return this.promo.value.trim().toUpperCase() !== this.appliedPromo; }

  protected async submit() {
    const quote = this.quote();
    const account = this.account();
    if (!quote || this.promoNeedsApply || !this.paymentAvailable || this.busy()) return;
    this.safety.setValidators(this.needsSafety ? Validators.requiredTrue : null);
    this.safety.updateValueAndValidity();
    this.safety.markAsTouched();
    if (this.safety.invalid) {
      this.focusInvalid();
      return;
    }
    const booker = this.booker.getRawValue();
    for (const key of Object.keys(booker) as (keyof typeof booker)[]) booker[key] = booker[key].trim();
    booker.phone = parsePhone(booker.phone)?.number ?? booker.phone;
    this.pending.set({
      key: crypto.randomUUID(),
      accountId: account?.id ?? null,
      input: {
        ...this.quoteInput(this.appliedPromo), booker,
        travellers: this.travellers.getRawValue().map(value => ({ fullName: value.fullName.trim(),
          ...(value.phone.trim() ? { phone: parsePhone(value.phone.trim())?.number ?? value.phone.trim() } : {}),
          ...(value.email.trim() ? { email: value.email.trim().toLowerCase() } : {}),
        })),
        childSafetyAgreed: this.safety.value, quotedTotalCents: quote.totalCents,
        paymentMethod: quote.totalCents === 0 ? 'free' : 'card',
      },
    });
    await this.create();
  }

  protected async create() {
    const pending = this.pending();
    if (!pending || this.busy()) return;
    if (pending.accountId !== null && pending.accountId !== this.account()?.id) {
      this.account.set(null);
      this.errors.set(['Sign in with the account that started this booking to retry it.']);
      return;
    }
    this.busy.set(true);
    this.errors.set([]);
    let result: BookingResult | undefined;
    try {
      result = await this.api.create(pending.input, pending.key, pending.accountId === null);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500 &&
          ![401, 403, 408, 429].includes(error.status)) {
        this.pending.set(null);
        this.quote.set(null);

      }
      this.errors.set(bookingError(error, 'Could not verify whether the request was saved. Retry the same request to avoid a duplicate.'));
      this.checkSession(error);
    } finally {
      this.busy.set(false);
    }
    if (!result) return;
    this.pending.set(null);
    this.result.set(result);
    this.paymentVerified.set(false);
    this.returned.set('');
    if (result.paymentMethod === 'free') this.toast.success('Your booking request was submitted. No payment is required.');
    this.returnId.set(result.id);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { booking: result.id }, replaceUrl: true });
    this.focusPanel();
    if (result.paymentMethod === 'card') await this.checkout(true);
  }

  protected async checkout(start: boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    this.errors.set([]);
    this.paymentVerified.set(false);
    try {
      const result = await this.api.checkout(this.returnId(), start, !this.account());
      this.result.set(result);
      // A return URL is only a hint. Success requires the reconciled server status.
      this.paymentVerified.set(!start && this.returned() === 'success' &&
        result.paymentMethod === 'card' && result.paymentStatus === 'paid');
      if (start && result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        if (start && result.status === 'pending_payment') this.errors.set(['No open checkout is available. Contact dispatch with your booking reference.']);
        this.focusPanel();
      }
    } catch (error) {
      this.errors.set(bookingError(error, 'Could not verify checkout. Try again or contact dispatch.'));
      this.checkSession(error);
    } finally {
      this.busy.set(false);
    }
  }

  private checkSession(error: unknown) {
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.account.set(null);
      this.result.set(null);
    }
  }
}
