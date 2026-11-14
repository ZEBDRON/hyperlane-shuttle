import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Page } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient, ToastService } from '@hyperlane-shuttle/shuttle-auth';
import { bookingError } from './booking-api';

interface SavedPassenger { id: string; fullName: string; phone: string | null; notes: string | null }

@Component({
  selector: 'app-saved-passengers',
  template: `
    <div class="passengers-heading">
      <h2>Saved Passengers</h2>
      <button class="btn ghost" type="button" [disabled]="loading()" (click)="load()">Refresh</button>
    </div>
    @if (loading()) {
      <p role="status">Loading saved passengers…</p>
    } @else if (failed()) {
      <p>Saved passengers could not be loaded. Use Refresh to try again.</p>
    } @else {
      <ul>
        @for (person of passengers(); track person.id) {
          <li>
            <h3>{{ person.fullName }}</h3>
            @if (person.phone) { <p><a [href]="'tel:' + person.phone">{{ person.phone }}</a></p> }
            @if (person.notes) { <p class="passenger-notes">{{ person.notes }}</p> }
          </li>
        } @empty {
          <li>Saved passengers will appear here automatically from your bookings.</li>
        }
      </ul>
    }
  `,
  styles: [`
    .passengers-heading { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    h2 { margin: 0; }
    ul { list-style: none; padding: 0; margin: 1rem 0 0; }
    li { padding: 1rem; margin: .75rem 0; border: 1px solid #e2e8f0; border-radius: 16px; background: #fbfdff; overflow-wrap: anywhere; }
    h3, p { margin: 0 0 .4rem; }
    .passenger-notes { white-space: pre-line; color: #64748b; }
  `],
})
export class SavedPassengers implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(ShuttleAuthClient);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  readonly passengers = signal<SavedPassenger[]>([]);
  readonly loading = signal(false);
  readonly failed = signal(false);

  ngOnInit() { void this.load(); }

  async load() {
    if (this.loading()) return;
    this.loading.set(true);
    this.failed.set(false);
    try {
      const passengers: SavedPassenger[] = [];
      let page = 1;
      while (true) {
        const result = await firstValueFrom(this.http.get<Page<SavedPassenger>>(this.auth.url('/saved-passengers'), {
          withCredentials: true, params: { page, pageSize: 100 },
        }));
        if (this.destroy.destroyed) return;
        passengers.push(...result.items);
        if (!result.items.length || passengers.length >= result.total) break;
        page++;
      }
      this.passengers.set(passengers);
    } catch (error) {
      if (this.destroy.destroyed) return;
      this.failed.set(true);
      this.toast.error(bookingError(error, 'Could not load saved passengers. Please try again.').join('\n'));
    } finally {
      this.loading.set(false);
    }
  }
}
