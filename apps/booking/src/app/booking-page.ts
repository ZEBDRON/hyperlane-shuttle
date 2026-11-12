import { CurrencyPipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient, ShuttleAuthPage, ShuttlePhoneInput, ToastService } from '@hyperlane-shuttle/shuttle-auth';
import {
  BookingApi, BookingOptions, BookingResult, CreateBooking, Departure, Place, Quote, QuoteInput,
  RouteOption, Stop, StopChoice, bookingError,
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
  imports: [ReactiveFormsModule, CurrencyPipe, NgTemplateOutlet, RouterLink, ShuttleAuthPage, ShuttlePhoneInput],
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
  protected readonly steps = ['Trip', 'Passengers', 'Details', 'Checkout'];
  protected readonly counters = [
    { key: 'adults', name: 'Adult', hint: 'Passenger age 12+', min: 1 },
    { key: 'children', name: 'Children 2–11', hint: 'Bring the appropriate booster or child seat.', min: 0 },
    { key: 'infants', name: 'Infant under 2 years', hint: 'Book a seat and bring an approved rear-facing infant car seat.', min: 0 },
  ] as const;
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
  protected readonly passengers = this.fb.group({ adults: 1, children: 0, infants: 0 });
  protected readonly booker = this.fb.group({
    name: ['', text(255)], email: ['', [Validators.required, Validators.email, Validators.maxLength(255)]],
    phone: ['', [Validators.required, ...bookerPhone]], altPhone: ['', bookerPhone],
    address: ['', Validators.maxLength(4096)], notes: ['', Validators.maxLength(4096)],
  });
  protected readonly travellers = this.fb.array([this.travellerForm()]);
  protected readonly useBooker = this.fb.control(true);
  protected readonly promo = this.fb.control('', promoCode);
  protected readonly payment = this.fb.control<'card' | 'manual'>('card');
  protected readonly safety = this.fb.control(false);
  protected readonly checkoutForm = this.fb.group({ promo: this.promo, payment: this.payment, safety: this.safety });
  protected readonly step = signal(0);
  protected readonly errors = signal<string[]>([]);
  protected readonly promoErrors = signal<string[]>([]);
  protected readonly scheduleError = signal<string[]>([]);
  protected readonly catalogError = signal<string[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadingTrips = signal(false);
  protected readonly busy = signal(false);
  protected readonly quote = signal<Quote | null>(null);
  protected readonly options = signal<BookingOptions | null>(null);
  protected readonly account = signal<AccountProfile | null>(null);
  protected readonly trips = signal<Departure[]>([]);
  protected readonly result = signal<BookingResult | null>(null);
  protected readonly pending = signal<{ input: CreateBooking; key: string; accountId: string } | null>(null);
  protected readonly returnId = signal('');
  protected readonly returned = signal('');
  protected readonly locations = signal<Location[]>([]);
  protected readonly routes = signal<RouteOption[]>([]);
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
      if (this.step() === 3 && this.options() && (!this.options()?.bookingEnabled || (this.quote() && !this.paymentAvailable))) {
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
      if (eligible(account)) this.account.set(account);
    } catch {
      // A guest can browse the form and sign in when ready for a quote.
    }
    if (this.returnId()) {
      this.loading.set(false);
      if (this.account()) await this.checkout(false);
    }
  }

  protected async loadCatalog() {
    this.loading.set(true);
    this.catalogError.set([]);
    try {
      const [airports, cities, routes, stops, options] = await Promise.all([
        this.api.list<Place>('/catalog/airports'), this.api.list<Place>('/catalog/cities'),
        this.api.list<RouteOption>('/catalog/routes'), this.api.list<Stop>('/catalog/stops'), this.api.options(),
      ]);
      this.locations.set([
        ...airports.map(place => ({ value: 'airport:' + place.id, name: place.name, label: place.code ? `${place.name} (${place.code})` : place.name })),
        ...cities.map(place => ({ value: 'city:' + place.id, name: place.name, label: place.name })),
      ]);
      this.routes.set(routes);
      this.stops.set(stops);
      this.options.set(options);
      this.payment.setValue(options.cardEnabled ? 'card' : 'manual');
    } catch (error) {
      this.catalogError.set(bookingError(error, 'Booking options are temporarily unavailable. Please try again.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected get total() {
    const { adults, children, infants } = this.passengers.getRawValue();
    return adults + children + infants;
  }
  protected get needsSafety() { return this.passengers.controls.children.value + this.passengers.controls.infants.value > 0; }
  protected get selectedRoute() {
    const { from, to } = this.trip.getRawValue();
    return this.routes().find(route =>
      route.from_type + ':' + route.from_id === from && route.to_type + ':' + route.to_id === to);
  }
  protected get departure() { return this.trips().find(trip => trip.id === this.trip.controls.tripId.value); }
  protected get dateLabel() {
    const { date } = this.trip.getRawValue();
    return date + ' at ' + this.formatTime(this.departure?.departure_time ?? '');
  }
  protected get paymentAvailable() {
    if (!this.options()?.bookingEnabled) return false;
    if (this.quote()?.totalCents === 0) return true;
    return this.payment.value === 'card' ? this.options()?.cardEnabled : this.options()?.manualEnabled;
  }

  protected places(direction: 'from' | 'to') {
    const from = this.trip.controls.from.value;
    return this.locations().filter(place => this.routes().some(route =>
      (direction === 'from' || !from || route.from_type + ':' + route.from_id === from) &&
      route[direction + '_type' as 'from_type' | 'to_type'] + ':' + route[direction + '_id' as 'from_id' | 'to_id'] === place.value));
  }

  protected location(value: string) { return this.locations().find(place => place.value === value); }

  protected points(side: Side) {
    const value = this.trip.controls[side === 'pickup' ? 'from' : 'to'].value;
    return this.stops().filter(stop => stop.point_type + ':' + stop[stop.point_type === 'city' ? 'city_id' : 'airport_id'] === value);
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

  protected async changeRoute() {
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
    const route = this.selectedRoute;
    const { date, tripId } = this.trip.controls;
    this.clearQuote();
    tripId.reset();
    this.trips.set([]);
    this.loadingTrips.set(false);
    this.scheduleError.set([]);
    date.updateValueAndValidity();
    if (!route || date.invalid) return;
    this.loadingTrips.set(true);
    try {
      const trips = await this.api.list<Departure>('/catalog/trips', { route_id: route.id, trip_date: date.value });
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

  private travellerForm() {
    return this.fb.group({
      fullName: ['', text(255)], phone: ['', [Validators.required, ...phone]], notes: ['', Validators.maxLength(2000)],
    });
  }

  protected updateStop(side: Side) {
    const { pointId, addressLine1, city, postalCode } = this.trip.controls[side].controls;
    const selectedCity = this.location(this.trip.controls[side === 'pickup' ? 'from' : 'to'].value)?.name;
    city.setValidators([...text(100), control => cityKey(control.value) === cityKey(selectedCity ?? '') ? null : { cityMismatch: true }]);
    for (const control of [addressLine1, city, postalCode]) {
      if (pointId.value === 'custom') control.enable();
      else control.disable();
    }
    this.clearQuote();
  }

  protected adjust(key: 'adults' | 'children' | 'infants', change: number) {
    const control = this.passengers.controls[key];
    control.setValue(control.value + change);
    if (!this.needsSafety) this.safety.reset();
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
        this.trip.controls.date.updateValueAndValidity();
        this.trip.markAllAsTouched();
        if (!this.selectedRoute || this.trip.invalid || !this.departure) {
          this.focusInvalid();
          return;
        }
        this.go(1);
        break;
      case 1:
        if (this.total > 100) {
          this.errors.set(['Choose up to 100 passengers.']);
          return;
        }
        while (this.travellers.length > this.total) this.travellers.removeAt(this.travellers.length - 1);
        while (this.travellers.length < this.total) this.travellers.push(this.travellerForm());
        this.syncTraveller();
        if (this.account() && !(await this.refreshQuote())) return;
        this.go(2);
        break;
      case 2:
        this.syncTraveller();
        this.booker.markAllAsTouched();
        this.travellers.markAllAsTouched();
        if (this.booker.invalid || this.travellers.invalid) {
          this.focusInvalid();
          return;
        }
        this.go(3);
        if (this.account() && !this.quote()) await this.refreshQuote();
        break;
    }
  }

  protected syncTraveller() {
    if (this.useBooker.value) {
      this.travellers.at(0).patchValue({ fullName: this.booker.controls.name.value, phone: this.booker.controls.phone.value });
    }
  }

  protected async signedIn(account: AccountProfile) {
    this.account.set(account);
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
      const quote = await this.api.quote(this.quoteInput(requestedCode));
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
    if (!account || !quote || this.promoNeedsApply || !this.paymentAvailable || this.busy()) return;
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
    booker.altPhone = parsePhone(booker.altPhone)?.number ?? booker.altPhone;
    this.pending.set({
      key: crypto.randomUUID(),
      accountId: account.id,
      input: {
        ...this.quoteInput(this.appliedPromo), booker,
        travellers: this.travellers.getRawValue().map((value, index) => ({
          fullName: value.fullName.trim(), phone: index === 0 && this.useBooker.value ? booker.phone : value.phone.trim(),
          notes: value.notes.trim(),
        })),
        childSafetyAgreed: this.safety.value, quotedTotalCents: quote.totalCents,
        paymentMethod: quote.totalCents === 0 ? 'free' : this.payment.value,
      },
    });
    await this.create();
  }

  protected async create() {
    const pending = this.pending();
    if (!pending || this.busy()) return;
    if (pending.accountId !== this.account()?.id) {
      this.account.set(null);
      this.errors.set(['Sign in with the account that started this booking to retry it.']);
      return;
    }
    this.busy.set(true);
    this.errors.set([]);
    let result: BookingResult | undefined;
    try {
      result = await this.api.create(pending.input, pending.key);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500 &&
          ![401, 403, 408, 429].includes(error.status)) {
        this.pending.set(null);
        this.quote.set(null);
      } else if (error instanceof HttpErrorResponse && error.status === 403 && error.error?.message === 'Manual payment is unavailable') {
        this.pending.set(null);
      }
      this.errors.set(bookingError(error, 'Could not verify whether the request was saved. Retry the same request to avoid a duplicate.'));
      this.checkSession(error);
    } finally {
      this.busy.set(false);
    }
    if (!result) return;
    this.pending.set(null);
    this.result.set(result);
    this.toast.success('Your booking request was saved. Reference ' + result.bookingNumber + '.');
    this.returnId.set(result.id);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { booking: result.id }, replaceUrl: true });
    this.focusPanel();
    if (result.paymentMethod === 'card') await this.checkout(true);
  }

  protected async checkout(start: boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    this.errors.set([]);
    try {
      const result = await this.api.checkout(this.returnId(), start);
      this.result.set(result);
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
