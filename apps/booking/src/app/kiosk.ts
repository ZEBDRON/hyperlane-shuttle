import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { HYPER_CORE_API_BASE, ShuttlePhoneInput, ToastService } from '@hyperlane-shuttle/shuttle-auth';

interface DestinationChoice { fromLocationId: string; toLocationId: string; airport: string; city: string }
interface Stop { id: string; locationId: string; pointType: 'airport' | 'city'; name: string }
interface Trip { id: string; fromLocationId: string; toLocationId: string; departureTime: string; estimatedDepartureAt?: string | null; remaining: number }
interface Checkout { bookingNumber: string; status: string; paymentStatus: string; checkoutUrl?: string }

@Component({
  imports: [FormsModule, ShuttlePhoneInput],
  template: `
    <main>
      <h1>Airport Shuttle</h1>
      @if (checkout(); as result) {
        <p>Booking {{ result.bookingNumber }} · {{ result.status }}</p>
        @if (result.checkoutUrl) { <a [href]="result.checkoutUrl">Continue to card payment</a> }
        @if (result.paymentStatus === 'paid') { <p>Payment verified. Sign in on your own device for a receipt.</p> }
        <button type="button" (click)="reset()" [disabled]="busy()">Start a new booking</button>
      } @else if (ready()) {
        <label>Date <input type="date" [(ngModel)]="date" (ngModelChange)="loadSchedule()"></label>
        <form #bookingForm="ngForm" (ngSubmit)="bookingForm.valid && submit()" (input)="total.set(null)" autocomplete="off">
          <label>Departure
            <select name="trip" [(ngModel)]="tripId" (ngModelChange)="changeTrip()" required>
              <option value="">Choose a departure</option>
              @for (trip of trips(); track trip.id) {
                <option [value]="trip.id" [disabled]="trip.remaining < 1">{{ trip.departureTime }}{{ trip.estimatedDepartureAt ? ' (estimated: ' + trip.estimatedDepartureAt.replace('T', ' ').slice(0, 16) + ')' : '' }} · {{ route(trip) }} · {{ trip.remaining }} seats</option>
              }
            </select>
          </label>
          <label>Airport pickup
            <select name="pickup" [(ngModel)]="pickupId" required>
              <option value="">Choose a stop</option>
              @for (stop of pickupStops(); track stop.id) { <option [value]="stop.id">{{ stop.name }}</option> }
            </select>
          </label>
          <label>Drop-off
            <select name="dropoff" [(ngModel)]="dropoffId" required>
              <option value="">Choose a stop</option>
              @for (stop of dropoffStops(); track stop.id) { <option [value]="stop.id">{{ stop.name }}</option> }
              <option value="custom">Custom address</option>
            </select>
          </label>
          @if (dropoffId === 'custom') {
            <label>Street address <input name="street" [(ngModel)]="street" required maxlength="255"></label>
            <label>Postal code <input name="postal" [(ngModel)]="postal" maxlength="7"></label>
          }
          <label>Adults <input name="adults" type="number" [(ngModel)]="adults" min="1" max="15" required></label>
          <label>Children <input name="children" type="number" [(ngModel)]="children" min="0" max="14" required></label>
          <label>Infants <input name="infants" type="number" [(ngModel)]="infants" min="0" max="14" required></label>
          <label>Booker name <input name="booker" [(ngModel)]="name" required maxlength="255"></label>
          <label>Email <input name="email" type="email" [(ngModel)]="email" required maxlength="255"></label>
          <label>Phone <shuttle-phone-input name="phone" [(ngModel)]="phone" (changed)="total.set(null)" required /></label>
          @if (children || infants) {
            <label><input name="safety" type="checkbox" [(ngModel)]="safety" required> I acknowledge the child seat notice.</label>
          }
          <label><input name="terms" type="checkbox" [(ngModel)]="terms" required> I accept the booking and refund terms.</label>
          @if (total() !== null) { <p>Quoted total CAD {{ amount() }}</p> }
          <button type="submit" [disabled]="busy()">{{ total() === null ? 'Review fare' : 'Book and pay by card' }}</button>
          <button type="button" (click)="reset()" [disabled]="busy()">Clear this session</button>
        </form>
      } @else {
        <button type="button" (click)="initialize()" [disabled]="busy()">Start booking</button>
      }
    </main>
  `,
  styles: [`main { max-width: 34rem; margin: 2rem auto; padding: 1rem; } form, label { display: grid; gap: .4rem; margin: .65rem 0; } button { margin-right: .5rem; }`],
})
export class KioskPage implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(HYPER_CORE_API_BASE);
  private csrfToken = '';
  private timer?: ReturnType<typeof setTimeout>;
  private requestKey = '';
  private epoch = 0;
  readonly ready = signal(false);
  readonly busy = signal(false);
  private readonly toast = inject(ToastService);
  readonly total = signal<number | null>(null);
  readonly checkout = signal<Checkout | null>(null);
  readonly trips = signal<Trip[]>([]);
  private destinations: DestinationChoice[] = [];
  private stops: Stop[] = [];
  date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  tripId = '';
  pickupId = '';
  dropoffId = '';
  street = '';
  postal = '';
  adults = 1;
  children = 0;
  infants = 0;
  name = '';
  email = '';
  phone = '';
  safety = false;
  terms = false;

  ngOnInit() { void this.initialize(); }
  ngOnDestroy() { this.clear(); }

  async initialize() {
    await this.run(async epoch => {
      const bootstrap = await this.get<{ csrfToken: string; idleSeconds: number }>('bootstrap');
      if (epoch !== this.epoch) return;
      this.csrfToken = bootstrap.csrfToken;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.clear();
        this.toast.warning('Kiosk session ended. Start again for a new booking.');
      }, bootstrap.idleSeconds * 1000);
      try {
        const checkout = await this.post<Checkout>('resume', {});
        if (epoch === this.epoch) this.checkout.set(checkout);
        return;
      } catch (error) {
        if (!(error instanceof HttpErrorResponse && error.status === 404)) throw error;
      }
      const catalog = await this.get<{ destinations: DestinationChoice[]; stops: Stop[] }>('catalog');
      if (epoch !== this.epoch) return;
      this.destinations = catalog.destinations;
      this.stops = catalog.stops;
      this.ready.set(true);
      await this.schedule(epoch);
    });
  }

  async loadSchedule() {
    this.tripId = '';
    this.changeTrip();
    await this.run(epoch => this.schedule(epoch));
  }

  changeTrip() {
    this.total.set(null);
    this.pickupId = this.pickupStops()[0]?.id ?? '';
    this.dropoffId = '';
  }

  route(trip: Trip) {
    const destination = this.destinations.find(place => place.fromLocationId === trip.fromLocationId && place.toLocationId === trip.toLocationId);
    return destination ? destination.airport + ' → ' + destination.city : '';
  }
  pickupStops() { return this.stops.filter(stop => stop.pointType === 'airport' && stop.locationId === this.selectedDestination()?.fromLocationId); }
  dropoffStops() { return this.stops.filter(stop => stop.pointType === 'city' && stop.locationId === this.selectedDestination()?.toLocationId); }
  amount() { return ((this.total() ?? 0) / 100).toFixed(2); }

  async submit() {
    await this.run(async epoch => {
      const selection = {
        serviceMode: 'shuttle', tripId: this.tripId, adults: this.adults, children: this.children, infants: this.infants,
        pickup: { pointId: this.pickupId },
        dropoff: this.dropoffId === 'custom'
          ? { address: { addressLine1: this.street, city: this.selectedDestination()?.city, province: 'BC', postalCode: this.postal || undefined } }
          : { pointId: this.dropoffId },
      };
      if (this.total() === null) {
        const quote = await this.post<{ totalCents: number }>('quote', selection);
        if (epoch === this.epoch) this.total.set(quote.totalCents);
        return;
      }
      this.requestKey ||= crypto.randomUUID();
      const checkout = await this.post<Checkout>('checkout', {
        ...selection, termsAgreed: this.terms, childSafetyAgreed: this.safety, paymentMethod: 'card',
        quotedTotalCents: this.total(), booker: { name: this.name, email: this.email, phone: this.phone },
        travellers: Array.from({ length: this.adults + this.children + this.infants }, (_, index) => ({
          fullName: index === 0 ? this.name : 'Traveller ' + (index + 1),
        })),
      }, this.requestKey);
      if (epoch !== this.epoch) return;
      this.street = this.postal = this.name = this.email = this.phone = '';
      this.checkout.set(checkout);
    });
  }

  async reset() {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.post('reset', {}); }
    catch { /* A server-side idle expiry may already have ended this session. */ }
    finally { this.clear(); }
  }

  private selectedDestination() {
    const trip = this.trips().find(value => value.id === this.tripId);
    return this.destinations.find(place => place.fromLocationId === trip?.fromLocationId && place.toLocationId === trip?.toLocationId);
  }

  private async schedule(epoch: number) {
    const result = await this.get<{ items: Trip[] }>('schedule?date=' + encodeURIComponent(this.date));
    if (epoch === this.epoch) this.trips.set(result.items);
  }

  private async run(action: (epoch: number) => Promise<void>) {
    if (this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.toast.clear();
    try { await action(epoch); }
    catch {
      if (epoch === this.epoch) this.toast.error('Kiosk request unavailable. Check your selection or ask dispatch for help.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private clear() {
    this.epoch++;
    if (this.timer) clearTimeout(this.timer);
    this.ready.set(false);
    this.busy.set(false);
    this.checkout.set(null);
    this.total.set(null);
    this.trips.set([]);
    this.tripId = this.pickupId = this.dropoffId = this.street = this.postal = this.name = this.email = this.phone = '';
    this.adults = 1;
    this.children = this.infants = 0;
    this.safety = this.terms = false;
    this.requestKey = this.csrfToken = '';
  }

  private get<T>(path: string) {
    return firstValueFrom(this.http.get<T>(this.apiBase + '/kiosk/' + path, { withCredentials: true }));
  }

  private post<T>(path: string, body: unknown, key?: string) {
    return firstValueFrom(this.http.post<T>(this.apiBase + '/kiosk/' + path, body, {
      withCredentials: true, headers: { 'X-CSRF-Token': this.csrfToken, ...(key ? { 'Idempotency-Key': key } : {}) },
    }));
  }
}
