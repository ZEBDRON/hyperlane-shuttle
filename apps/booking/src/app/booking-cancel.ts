import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ToastService } from '@hyperlane-shuttle/shuttle-auth';
import { BookingApi, bookingError } from './booking-api';

@Component({
  selector: 'app-booking-cancel',
  imports: [FormsModule],
  template: `
    <section class="cancel-confirmation" aria-label="Confirm booking cancellation" [attr.aria-busy]="loading() || saving()">
      <h4>Cancel this booking?</h4>
      @if (loading()) {
        <p role="status">Checking booking details…</p>
      } @else {
        <p>Your reservation will be cancelled and its seats released.</p>
        @if (paid()) { <p class="refund-note">For a refund of your payment, please contact dispatch after cancellation.</p> }
        <form #cancelForm="ngForm" (ngSubmit)="cancelForm.valid && confirm()">
          <label>Reason (optional)
            <textarea name="reason" [(ngModel)]="reason" maxlength="500" rows="2" [disabled]="saving()"></textarea>
          </label>
          <div class="cancel-actions">
            @if (conflict()) {
              <button class="btn ghost" type="button" (click)="load()">Reload booking</button>
            } @else {
              <button class="btn cancel-button" type="submit" [disabled]="saving()">{{ saving() ? 'Cancelling…' : 'Confirm cancellation' }}</button>
            }
            <button class="btn ghost" type="button" [disabled]="saving()" (click)="closed.emit()">Keep booking</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: [`
    .cancel-confirmation { margin-top: 1rem; padding: 1rem; border: 1px solid #fecaca; border-radius: 14px; background: #fff; }
    h4 { margin: 0; color: #991b1b; font-size: 1.1rem; }
    p { margin: .75rem 0; }
    label { display: grid; gap: .5rem; font-weight: 700; }
    textarea { box-sizing: border-box; width: 100%; min-height: 48px; padding: .75rem; border: 1px solid #cbd5e1; border-radius: 12px; font: inherit; font-size: 16px; resize: vertical; }
    textarea:focus-visible { outline: 3px solid #0a65a8; outline-offset: 2px; }
    .cancel-actions { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: 1rem; }
    .cancel-actions .cancel-button { min-height: 48px; background: #b91c1c; color: #fff; }
    .refund-note { color: #92400e; }
    @media (max-width: 600px) { .cancel-actions .btn { width: 100%; } }
  `],
})
export class BookingCancel implements OnInit {
  private readonly api = inject(BookingApi);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  readonly bookingId = input.required<string>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  readonly savingChange = output<boolean>();
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly conflict = signal(false);
  readonly paid = signal(false);
  reason = '';

  ngOnInit() { void this.load(); }

  async load() {
    if (this.saving()) return;
    this.loading.set(true);
    try {
      const booking = await this.api.detail(this.bookingId());
      if (this.destroy.destroyed) return;
      if (booking.status === 'cancelled') {
        this.toast.info('This booking is already cancelled.');
        this.saved.emit();
        return;
      }
      if (!['pending_payment', 'pending_confirmation', 'confirmed'].includes(booking.status)) {
        this.toast.warning('This booking can no longer be cancelled online.');
        this.closed.emit();
        return;
      }
      this.revision = Number(booking.revision);
      this.paid.set(booking.paymentStatus === 'paid');
      this.conflict.set(false);
    } catch (error) {
      if (this.destroy.destroyed) return;
      this.toast.error(bookingError(error, 'Could not load the booking. Please try again.').join('\n'));
      this.closed.emit();
    } finally {
      this.loading.set(false);
    }
  }

  async confirm() {
    if (this.loading() || this.saving() || this.conflict()) return;
    this.saving.set(true);
    this.savingChange.emit(true);
    let saved = false;
    try {
      const result = await this.api.cancel(this.bookingId(), this.revision, this.reason);
      if (this.destroy.destroyed) return;
      this.toast.success('Your booking has been cancelled.');
      if (result.refundReviewRequired) this.toast.info('Contact dispatch to discuss a refund for this booking.');
      saved = true;
    } catch (error) {
      if (this.destroy.destroyed) return;
      if (error instanceof HttpErrorResponse && error.status === 409) {
        this.conflict.set(true);
        this.toast.warning(bookingError(error, 'Reload your booking before trying again.').join('\n'));
      } else {
        this.toast.error(bookingError(error, 'Could not confirm cancellation. Refresh your bookings and try again.').join('\n'));
      }
    } finally {
      this.saving.set(false);
      if (!this.destroy.destroyed) this.savingChange.emit(false);
    }
    if (saved) this.saved.emit();
  }
}
