import { PassengerSafetyDialog } from './passenger-safety-dialog';
import { emailErrorMessage } from '@hyperlane-shuttle/shuttle-auth';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { HYPER_CORE_API_BASE, ShuttlePhoneInput, ToastService } from '@hyperlane-shuttle/shuttle-auth';

interface DestinationChoice { fromLocationId: string; toLocationId: string; airport: string; city: string }
interface Stop { id: string; locationId: string; pointType: 'airport' | 'city'; name: string }
interface Trip { id: string; fromLocationId: string; toLocationId: string; departureTime: string; estimatedDepartureAt?: string | null; remaining: number | null }
interface Checkout { bookingNumber: string; status: string; paymentStatus: string; checkoutUrl?: string }

@Component({
  imports: [FormsModule, ShuttlePhoneInput, PassengerSafetyDialog],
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
                <option [value]="trip.id" [disabled]="trip.remaining !== null && trip.remaining < 1">{{ trip.departureTime }}{{ trip.estimatedDepartureAt ? ' (estimated: ' + trip.estimatedDepartureAt.replace('T', ' ').slice(0, 16) + ')' : '' }} · {{ route(trip) }} · {{ trip.remaining === null ? 'Available' : trip.remaining + ' seats' }}</option>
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
              <option value="custom">＋ Add custom address (+$20 extra)</option>
              @for (stop of dropoffStops(); track stop.id) { <option [value]="stop.id">{{ stop.name }}</option> }
            </select>
          </label>
          @if (dropoffId === 'custom') {
            <label>Street address <input name="street" [(ngModel)]="street" required maxlength="255"></label>
            <label>Postal code <input name="postal" [(ngModel)]="postal" maxlength="7"></label>
          }
          <label for="kiosk-passengers">Passengers (including yourself)</label>
          <div class="passenger-counter">
            <button type="button" aria-label="Remove passenger" (click)="adjustPassengers(-1)" [disabled]="passengerCount <= 1 || busy()">−</button>
            <input id="kiosk-passengers" name="passengerCount" type="number" [ngModel]="passengerCount" readonly>
            <button type="button" aria-label="Add passenger" (click)="adjustPassengers(1)" [disabled]="passengerCount >= 100 || busy()">+</button>
          </div>
          @for (passenger of additionalPassengers; track passenger; let i = $index) {
            <fieldset><legend>Passenger {{ i + 2 }}</legend>
              <label>Name <input [name]="'passengerName' + i" [(ngModel)]="passenger.fullName" required maxlength="255"></label>
              <label>Phone number <shuttle-phone-input [name]="'passengerPhone' + i" [(ngModel)]="passenger.phone" required />
              </label>
              <label>Email address (optional) <input type="email" email [name]="'passengerEmail' + i" [(ngModel)]="passenger.email" maxlength="255"></label>
            </fieldset>
          }
          <label>Booker name <input name="booker" [(ngModel)]="name" required maxlength="255"></label>
          <label>Email <input name="email" type="email" [(ngModel)]="email" required maxlength="255"></label>
          <label><input name="childrenTravelling" type="checkbox" [(ngModel)]="childrenTravelling" (ngModelChange)="safety = false"> Children or infants are travelling with us</label>
          <label>Phone <shuttle-phone-input name="phone" [(ngModel)]="phone" (changed)="total.set(null)" required /></label>
          <label><input name="terms" type="checkbox" [(ngModel)]="terms" required> I accept the booking and refund terms.</label>
          @if (total() !== null) { <p>Quoted total CAD {{ amount() }}</p> }
          <button type="submit" [disabled]="busy()">{{ total() === null ? 'Review fare' : 'Book and pay by card' }}</button>
          <button type="button" (click)="reset()" [disabled]="busy()">Clear this session</button>
        </form>
      } @else {
        <button type="button" (click)="initialize()" [disabled]="busy()">Start booking</button>
      }
    </main>
    @if (safetyNotice()) { <app-passenger-safety-dialog (confirmed)="confirmPassengerSafety()" (cancelled)="safetyNotice.set(false)" /> }
  `,
  styles: [`main { max-width: 34rem; margin: 2rem auto; padding: 1rem; } form, label { display: grid; gap: .4rem; margin: .65rem 0; } button { margin-right: .5rem; } .passenger-counter{display:flex;align-items:center;gap:.5rem}.passenger-counter input{width:5rem;text-align:center}.passenger-counter button{min-width:44px;min-height:44px}`],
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
  passengerCount = 1;
  additionalPassengers: { fullName: string; phone: string; email: string }[] = [];
  childrenTravelling = false;
  name = '';
  email = '';
  phone = '';
  safety = false;
  readonly safetyNotice = signal(false);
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

  get needsSafety() { return this.childrenTravelling; }

  adjustPassengers(change: number) {
    this.passengerCount = Math.max(1, Math.min(100, this.passengerCount + change));
    while (this.additionalPassengers.length > this.passengerCount - 1) this.additionalPassengers.pop();
    while (this.additionalPassengers.length < this.passengerCount - 1) this.additionalPassengers.push({ fullName: '', phone: '', email: '' });
    this.total.set(null);
    this.safety = false;
  }

  async confirmPassengerSafety() { this.safety = true; this.safetyNotice.set(false); await this.submit(); }

  async submit() {
    if (this.additionalPassengers.some(passenger => !passenger.fullName.trim() || !passenger.phone.trim())) { this.toast.error('Enter the name and phone number of every additional passenger.'); return; }
    if (this.needsSafety && !this.safety) { this.safetyNotice.set(true); return; }
    await this.run(async epoch => {
      const selection = {
        serviceMode: 'shuttle', tripId: this.tripId, passengerCount: this.passengerCount,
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
        travellers: [{ fullName: this.name, phone: this.phone, email: this.email }, ...this.additionalPassengers.map(passenger => ({ fullName: passenger.fullName.trim(), phone: passenger.phone.trim(), ...(passenger.email.trim() ? { email: passenger.email.trim().toLowerCase() } : {}) }))],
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
    catch (error) {
      if (epoch === this.epoch) this.toast.error(emailErrorMessage(error) ?? 'Kiosk request unavailable. Check your selection or ask dispatch for help.');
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
    this.passengerCount = 1;
    this.additionalPassengers = [];
    this.childrenTravelling = false;
    this.safety = this.terms = false;
    this.safetyNotice.set(false);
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
