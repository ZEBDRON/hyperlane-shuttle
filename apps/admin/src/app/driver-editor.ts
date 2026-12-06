import { AfterViewInit, Component, ElementRef, ViewChild, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ShuttlePhoneInput } from '@hyperlane-shuttle/shuttle-auth/phone-input';
import { AdminApi } from './admin-api';

@Component({
  selector: 'app-driver-editor',
  imports: [FormsModule, ShuttlePhoneInput],
  template: `
    <dialog #dialog class="booking-dialog editor-dialog" aria-labelledby="driver-editor-title" (cancel)="cancel($event)">
      <div class="dialog-heading"><div><span class="eyebrow">DRIVER MANAGEMENT</span><h2 id="driver-editor-title">Add driver</h2></div><button type="button" class="icon-button" aria-label="Close" [disabled]="busy()" (click)="close()"><i class="pi pi-times"></i></button></div>
      <p class="editor-help">Create an active driver account. Drivers sign in with a code sent to their phone; no password is needed.</p>
      <form #form="ngForm" (ngSubmit)="form.valid && save()">
        <label for="driver-name">Full name *</label>
        <input id="driver-name" name="fullName" [(ngModel)]="fullName" required pattern=".*\\S.*" maxlength="255" autocomplete="name" [disabled]="busy()">
        <label for="driver-email">Email *</label>
        <input id="driver-email" name="email" type="email" email [(ngModel)]="email" required maxlength="255" autocomplete="email" [disabled]="busy()">
        <label [for]="phoneField.inputId">Mobile phone *</label>
        <shuttle-phone-input #phoneField name="phone" [(ngModel)]="phone" #phoneControl="ngModel" required [disabled]="busy()" />
        <small>Choose a country and enter the mobile number. Each driver needs a unique phone number.</small>
        @if (phoneControl.invalid && (phoneControl.touched || form.submitted)) { <small role="alert" class="phone-error">Enter a valid mobile number for the selected country.</small> }
        @if (error()) { <div class="message error" role="alert">{{ error() }}</div> }
        <div class="editor-actions"><button type="button" class="button" [disabled]="busy()" (click)="close()">Cancel</button><button class="button primary" [disabled]="busy() || !form.valid || !allowed()">{{ busy() ? 'Creating…' : 'Create driver' }}</button></div>
      </form>
    </dialog>
  `,
  styles: [`:host{display:contents}form{border:0;margin:0}input{display:block;width:100%;box-sizing:border-box;padding:12px;font:inherit;color:var(--ink,#0f172a);border:1px solid #a8b6c8;border-radius:8px}label{display:block;margin:18px 0 7px;font-weight:600}small,.editor-help{display:block;color:var(--muted,#526277);font-size:13px;line-height:1.6;margin-top:10px}.editor-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:24px}`],
})
export class DriverEditor implements AfterViewInit {
  private readonly api = inject(AdminApi);
  @ViewChild('dialog') dialog?: ElementRef<HTMLDialogElement>;
  readonly allowed = input(false);
  readonly saved = output<void>();
  readonly closed = output<void>();
  readonly busy = signal(false);
  readonly error = signal('');
  fullName = '';
  email = '';
  phone = '';
  ngAfterViewInit() { this.dialog?.nativeElement.showModal(); }
  cancel(event: Event) { event.preventDefault(); this.close(); }
  close() { if (this.busy()) return; this.dialog?.nativeElement.close(); this.closed.emit(); }
  async save() {
    if (!this.allowed() || this.busy()) return;
    const fullName = this.fullName.trim(), email = this.email.trim().toLowerCase(), phone = this.phone.trim();
    if (!fullName || !email || !phone) { this.error.set('Complete all required fields.'); return; }
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.createDriver({ fullName, email, phone });
      this.dialog?.nativeElement.close();
      this.saved.emit();
    } catch (error) {
      const message = error instanceof HttpErrorResponse ? error.error?.message : null;
      this.error.set(Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : 'Driver could not be created. Please try again.');
    } finally { this.busy.set(false); }
  }
}
