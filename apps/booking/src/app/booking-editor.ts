import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ToastService } from '@hyperlane-shuttle/shuttle-auth';
import { BookingApi, Departure, Stop, bookingError } from './booking-api';

@Component({
  selector: 'app-booking-editor',
  imports: [ReactiveFormsModule],
  templateUrl: './booking-editor.html',
  styleUrl: './booking-editor.scss',
})
export class BookingEditor implements OnInit {
  private readonly api = inject(BookingApi);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private locations: Record<string, string> = {};
  private scheduleVersion = 0;
  readonly bookingId = input.required<string>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  readonly savingChange = output<boolean>();
  readonly loading = signal(true);
  readonly loadingTrips = signal(false);
  readonly saving = signal(false);
  readonly conflict = signal(false);
  readonly trips = signal<Departure[]>([]);
  readonly pickupOptions = signal<Stop[]>([]);
  readonly dropoffOptions = signal<Stop[]>([]);
  readonly customPickup = signal('');
  readonly customDropoff = signal('');
  readonly today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Vancouver' }).format(new Date());
  readonly form = this.fb.group({
    date: ['', [Validators.required, Validators.pattern(/^\d{4}-\d{2}-\d{2}$/)]],
    tripId: ['', Validators.required],
    pickupPointId: ['', Validators.required],
    dropoffPointId: ['', Validators.required],
  });

  ngOnInit() { void this.load(); }

  async load() {
    if (this.saving()) return;
    this.loading.set(true);
    try {
      const [booking, stops] = await Promise.all([
        this.api.detail(this.bookingId()),
        this.api.list<Stop>('/catalog/stops'),
      ]);
      if (this.destroy.destroyed) return;
      if (booking.serviceMode !== 'shuttle' || !booking.airportId || !booking.cityId || !booking.direction || !booking.tripId ||
          !['pending_payment', 'pending_confirmation', 'confirmed'].includes(booking.status)) {
        this.toast.warning('This booking cannot be modified online. Please contact dispatch.');
        this.closed.emit();
        return;
      }
      this.locations = { airport_id: booking.airportId, city_id: booking.cityId, direction: booking.direction };
      this.revision = Number(booking.revision);
      const outbound = booking.direction === 'airport_to_city';
      this.pickupOptions.set(this.stopsFor(stops, outbound ? 'airport' : 'city', outbound ? booking.airportId : booking.cityId));
      this.dropoffOptions.set(this.stopsFor(stops, outbound ? 'city' : 'airport', outbound ? booking.cityId : booking.airportId));
      this.customPickup.set(booking.pickupAddressId ? booking.pickupName || 'Custom pickup address' : '');
      this.customDropoff.set(booking.dropoffAddressId ? booking.dropoffName || 'Custom drop-off address' : '');
      this.form.controls.pickupPointId.setValidators(booking.pickupAddressId ? [] : [Validators.required]);
      this.form.controls.dropoffPointId.setValidators(booking.dropoffAddressId ? [] : [Validators.required]);
      this.form.reset({
        date: booking.tripDate?.slice(0, 10) ?? this.today,
        tripId: '',
        pickupPointId: this.pickupOptions().find(stop => String(stop.id) === booking.pickupPointId)?.id ?? '',
        dropoffPointId: this.dropoffOptions().find(stop => String(stop.id) === booking.dropoffPointId)?.id ?? '',
      });
      this.conflict.set(false);
      await this.loadTrips(booking.tripId);
    } catch (error) {
      if (this.destroy.destroyed) return;
      this.toast.error(bookingError(error, 'Could not load this booking. Please try again.').join('\n'));
      this.closed.emit();
    } finally {
      this.loading.set(false);
    }
  }

  async loadTrips(selected = '') {
    const version = ++this.scheduleVersion;
    this.trips.set([]);
    this.form.controls.tripId.setValue('');
    const date = this.form.controls.date.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < this.today) {
      this.loadingTrips.set(false);
      return;
    }
    this.loadingTrips.set(true);
    try {
      const trips = await this.api.list<Departure>('/catalog/trips', { ...this.locations, trip_date: date });
      if (this.destroy.destroyed || version !== this.scheduleVersion) return;
      this.trips.set(trips);
      if (trips.some(trip => String(trip.id) === selected)) this.form.controls.tripId.setValue(selected);
    } catch (error) {
      if (this.destroy.destroyed || version !== this.scheduleVersion) return;
      this.toast.error(bookingError(error, 'Could not load shuttle times. Please try again.').join('\n'));
    } finally {
      if (version === this.scheduleVersion) this.loadingTrips.set(false);
    }
  }

  async save() {
    if (this.saving() || this.loading() || this.loadingTrips() || this.conflict()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid || this.form.controls.date.value < this.today) {
      this.toast.warning('Choose a valid date, shuttle time, pickup, and drop-off.');
      return;
    }
    const value = this.form.getRawValue();
    this.saving.set(true);
    this.savingChange.emit(true);
    this.form.disable();
    let saved = false;
    try {
      await this.api.reschedule(this.bookingId(), {
        revision: this.revision, tripId: value.tripId,
        ...(!this.customPickup() ? { pickup: { pointId: value.pickupPointId } } : {}),
        ...(!this.customDropoff() ? { dropoff: { pointId: value.dropoffPointId } } : {}),
      });
      if (this.destroy.destroyed) return;
      this.toast.success('Booking updated. Your trip date, time, and stops are saved.');
      saved = true;
    } catch (error) {
      if (this.destroy.destroyed) return;
      if (error instanceof HttpErrorResponse && error.status === 409 &&
          error.error?.message === 'Booking changed. Reload it before editing') {
        this.conflict.set(true);
        this.toast.warning('This booking changed elsewhere. Reload the latest details before modifying it.');
      } else {
        this.toast.error(bookingError(error, 'Could not save your changes. Please try again.').join('\n'));
      }
    } finally {
      this.form.enable();
      this.saving.set(false);
      if (!this.destroy.destroyed) this.savingChange.emit(false);
    }
    if (saved) this.saved.emit();
  }

  private stopsFor(stops: Stop[], type: 'airport' | 'city', id: string | number) {
    return stops.filter(stop => stop.point_type === type &&
      String(type === 'airport' ? stop.airport_id : stop.city_id) === String(id));
  }
}
