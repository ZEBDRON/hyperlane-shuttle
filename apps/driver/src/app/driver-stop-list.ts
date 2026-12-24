import { Component, computed, input, output } from '@angular/core';
import type { DriverNavigation, DriverPassengerProgress } from '@hyperlane-shuttle/api-contracts';
import { groupDriverStops, mapsDirections, stopResolved } from './driver-stops';

export type DriverPassengerRequest = { passengerId: string; action: 'call' } |
  { passengerId: string; revision: number; action: DriverPassengerProgress };

@Component({
  selector: 'app-driver-stop-list',
  templateUrl: './driver-stop-list.html',
  styleUrl: './driver-stop-list.scss',
})
export class DriverStopList {
  readonly navigation = input.required<DriverNavigation>();
  readonly busy = input(false);
  readonly error = input('');
  readonly notice = input('');
  readonly request = output<DriverPassengerRequest>();

  protected readonly stops = computed(() => groupDriverStops(this.navigation().bookings).map(stop => ({
    ...stop,
    complete: stopResolved(stop),
    directions: mapsDirections(stop.location),
  })));
  protected readonly canRecord = computed(() => ['open', 'departed'].includes(this.navigation().trip.status));
  protected readonly next = computed(() => this.canRecord() ? this.stops().find(stop => !stop.complete) : undefined);
  private swipe: { pointerId: number; row: EventTarget | null; x: number; y: number } | null = null;

  protected beginSwipe(event: PointerEvent, canBoard: boolean) {
    if (!canBoard || this.busy() || !event.isPrimary || event.pointerType === 'mouse' ||
        (event.target instanceof Element && event.target.closest('button, a'))) return;
    this.swipe = { pointerId: event.pointerId, row: event.currentTarget, x: event.clientX, y: event.clientY };
  }

  protected finishSwipe(event: PointerEvent, canBoard: boolean, passengerId: string, revision: number) {
    const start = this.swipe;
    if (!start || start.pointerId !== event.pointerId) return;
    this.swipe = null;
    const distance = event.clientX - start.x;
    if (canBoard && start.row === event.currentTarget && distance >= 72 && distance > 1.5 * Math.abs(event.clientY - start.y)) {
      this.submit({ passengerId, revision, action: 'pickup' });
    }
  }

  protected cancelSwipe(event: PointerEvent) {
    if (this.swipe?.pointerId === event.pointerId) this.swipe = null;
  }

  protected submit(request: DriverPassengerRequest) {
    if (!this.busy()) this.request.emit(request);
  }
}
