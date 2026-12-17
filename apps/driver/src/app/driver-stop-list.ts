import { Component, computed, input, output, signal } from '@angular/core';
import type { DriverNavigation, DriverPassenger, DriverPassengerAction } from '@hyperlane-shuttle/api-contracts';
import { groupDriverStops, mapsDirections, stopResolved } from './driver-stops';

export interface DriverProgress {
  passengerId: string;
  revision: number;
  action: DriverPassengerAction;
}

@Component({
  selector: 'app-driver-stop-list',
  templateUrl: './driver-stop-list.html',
  styleUrl: './driver-stop-list.scss',
})
export class DriverStopList {
  readonly navigation = input.required<DriverNavigation>();
  readonly busy = input(false);
  readonly error = input('');
  readonly progress = output<DriverProgress>();

  protected readonly stops = computed(() => groupDriverStops(this.navigation().bookings).map(stop => ({
    ...stop,
    complete: stopResolved(stop),
    directions: mapsDirections(stop.location),
    passengerTotal: stop.parties.reduce((total, party) => total + party.passengerTotal, 0),
  })));
  protected readonly canRecord = computed(() => ['open', 'departed'].includes(this.navigation().trip.status));
  protected readonly next = computed(() => this.canRecord() ? this.stops().find(stop => !stop.complete) : undefined);
  private readonly selected = signal<string | null>(null);
  protected readonly expanded = computed(() => this.selected() ?? this.next()?.key);

  protected select(key: string) {
    this.selected.set(this.expanded() === key ? '' : key);
  }

  protected record(passenger: DriverPassenger, revision: number, action: DriverPassengerAction) {
    if (this.busy()) return;
    this.progress.emit({ passengerId: passenger.id, revision, action });
  }

  protected phoneLink(phone: string | null): string | null {
    const number = phone?.replace(/[\s().-]/g, '') ?? '';
    return /^\+?\d{7,15}$/.test(number) ? 'tel:' + number : null;
  }
}
