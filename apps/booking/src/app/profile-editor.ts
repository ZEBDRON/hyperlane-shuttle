import { Component, DestroyRef, OnInit, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient, ShuttlePhoneInput, ToastService } from '@hyperlane-shuttle/shuttle-auth';
import { bookingError } from './booking-api';

@Component({
  selector: 'app-profile-editor',
  imports: [ReactiveFormsModule, ShuttlePhoneInput],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <p class="profile-note">Your email address and primary phone number identify your account. Contact support if you need them changed.</p>
      <label>Full legal name <input formControlName="fullName" autocomplete="name" maxlength="255" required></label>
      <label>Email address <input type="email" [value]="profile().email" disabled></label>
      <label>Primary phone <input type="tel" [value]="profile().phone || 'Not provided'" disabled></label>
      <label>Alternative phone <shuttle-phone-input formControlName="altPhone" /></label>
      <label>Address <textarea formControlName="address" autocomplete="street-address" rows="3" maxlength="4096"></textarea></label>
      <button class="btn primary" type="submit" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save Profile' }}</button>
    </form>
  `,
  styles: [`
    form, label { display: grid; gap: .5rem; }
    form { gap: 1rem; }
    label { font-weight: 700; min-width: 0; }
    input, textarea { box-sizing: border-box; width: 100%; min-height: 48px; padding: .8rem .9rem; border: 1px solid #cbd5e1; border-radius: 12px; font: inherit; font-size: 16px; color: #0f172a; background: #fff; }
    input:disabled { background: #f1f5f9; color: #64748b; opacity: 1; }
    textarea { resize: vertical; }
    input:focus-visible, textarea:focus-visible { outline: 3px solid #0a65a8; outline-offset: 2px; }
    .profile-note { margin: 0; color: #64748b; }
  `],
})
export class ProfileEditor implements OnInit {
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly auth = inject(ShuttleAuthClient);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  readonly profile = input.required<AccountProfile>();
  readonly updated = output<AccountProfile>();
  readonly savingChange = output<boolean>();
  readonly saving = signal(false);
  readonly form = this.fb.group({
    fullName: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(255)]],
    altPhone: ['', Validators.maxLength(32)],
    address: ['', Validators.maxLength(4096)],
  });

  ngOnInit() {
    const profile = this.profile();
    this.form.reset({ fullName: profile.fullName, altPhone: profile.altPhone ?? '', address: profile.address ?? '' });
  }

  async save() {
    if (this.saving()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      this.toast.warning('Check your name and alternative phone number.');
      return;
    }
    const value = this.form.getRawValue();
    this.saving.set(true);
    this.savingChange.emit(true);
    this.form.disable();
    try {
      const profile = await this.auth.mutate<AccountProfile>('me', {
        fullName: value.fullName.trim(), address: value.address.trim(),
        companyName: this.profile().companyName,
        ...(value.altPhone ? { altPhone: value.altPhone } : {}),
      }, 'PUT');
      if (this.destroy.destroyed) return;
      this.updated.emit(profile);
      this.toast.success('Profile saved.');
      this.form.reset({ fullName: profile.fullName, altPhone: profile.altPhone ?? '', address: profile.address ?? '' });
    } catch (error) {
      if (!this.destroy.destroyed) this.toast.error(bookingError(error, 'Could not save your profile. Please try again.').join('\n'));
    } finally {
      this.form.enable();
      this.saving.set(false);
      if (!this.destroy.destroyed) this.savingChange.emit(false);
    }
  }
}
