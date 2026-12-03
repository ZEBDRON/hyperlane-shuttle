import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ShuttleAuthClient } from '@hyperlane-shuttle/shuttle-auth/client';
import { ShuttlePhoneInput } from '@hyperlane-shuttle/shuttle-auth/phone-input';
import { DriverSession } from './driver-session';

const otpErrors: Record<string, string> = {
  OTP_ACCOUNT_NOT_FOUND: 'No driver account matches this phone number. Check the number or contact dispatch.',
  OTP_ACCOUNT_INACTIVE: 'Your driver account is inactive. Contact dispatch for access.',
  OTP_ACCOUNT_AMBIGUOUS: 'This number is linked to multiple driver accounts. Contact dispatch.',
  OTP_ACCOUNT_CHANGED: 'Your driver account details changed. Request a new code.',
  OTP_NOT_ALLOWED: 'This phone number needs to be verified by operations before you can sign in. Contact dispatch.',
  OTP_DELIVERY_FAILED: 'The text message could not be sent. Try again or contact dispatch.',
};

@Component({
  selector: 'app-driver-login',
  imports: [ReactiveFormsModule, ShuttlePhoneInput],
  templateUrl: './driver-login.html',
  styleUrl: './driver-login.scss',
})
export class DriverLogin implements OnInit {
  private readonly auth = inject(ShuttleAuthClient);
  private readonly session = inject(DriverSession);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly phoneField = viewChild('phoneField', { read: ElementRef });
  private readonly codeField = viewChild<ElementRef<HTMLInputElement>>('codeField');

  protected readonly phone = new FormControl('', { nonNullable: true, validators: [Validators.required] });
  protected readonly code = new FormControl('', { nonNullable: true, validators: [Validators.pattern(/^\d{6}$/), Validators.required] });
  protected readonly challenge = signal<{ id: string; phone: string } | null>(null);
  protected readonly busy = signal<'restore' | 'send' | 'verify' | 'cancel' | null>('restore');
  protected readonly error = signal('');
  protected readonly notice = signal('');

  async ngOnInit() {
    if (this.route.snapshot.queryParamMap.has('unavailable')) {
      this.error.set('We could not check your session. You can try to sign in below.');
      this.busy.set(null);
      return;
    }
    if (this.route.snapshot.queryParamMap.has('expired')) this.notice.set('Sign in again to continue.');
    try {
      if (await this.session.profile()) await this.openWorkspace();
    } catch {
      this.error.set('We could not check your session. You can try to sign in below.');
    } finally {
      this.busy.set(null);
    }
  }

  protected async sendCode() {
    if (this.busy()) return;
    const challenge = this.challenge();
    this.clearMessages();
    if (!challenge && this.phone.invalid) {
      this.error.set('Select the country code and enter a valid mobile number.');
      this.focusPhone();
      return;
    }
    const phone = challenge?.phone ?? this.phone.value;
    this.busy.set('send');
    try {
      const { challengeId } = await this.auth.mutate<{ challengeId: string }>('driver/otp/request', { identifier: phone });
      this.challenge.set({ id: challengeId, phone });
      this.code.reset();
      this.notice.set('Verification code sent.');
      this.focusField();
    } catch (error) {
      this.error.set(this.requestError(error, 'We could not send a verification code. Please try again.'));
    } finally {
      this.busy.set(null);
    }
  }

  protected async verifyCode() {
    const challenge = this.challenge();
    if (!challenge || this.busy()) return;
    this.clearMessages();
    if (this.code.invalid) {
      this.error.set('Enter the six-digit code from your text message.');
      this.codeField()?.nativeElement.focus();
      return;
    }
    this.busy.set('verify');
    try {
      const profile = await this.auth.authenticate('driver/otp/verify', { challengeId: challenge.id, code: this.code.value });
      if (profile.role !== 'driver') {
        this.error.set('This account does not have driver access.');
        return;
      }
      this.challenge.set(null);
      this.code.reset();
      await this.openWorkspace();
    } catch (error) {
      const fallback = error instanceof HttpErrorResponse && error.status === 401
        ? 'That code is invalid or has expired. Try again or request a new code.'
        : 'We could not verify the code. Please try again.';
      this.error.set(this.requestError(error, fallback));
    } finally {
      this.busy.set(null);
    }
  }

  protected async changePhone() {
    if (this.busy()) return;
    this.clearMessages();
    this.busy.set('cancel');
    try {
      await this.auth.mutate('otp/cancel', {});
      this.challenge.set(null);
      this.code.reset();
      this.focusField();
    } catch {
      this.error.set('We could not reset sign-in. Please try again.');
    } finally {
      this.busy.set(null);
    }
  }

  private clearMessages() {
    this.error.set('');
    this.notice.set('');
  }

  private focusField() {
    requestAnimationFrame(() => {
      const code = this.codeField();
      if (code) code.nativeElement.focus();
      else this.focusPhone();
    });
  }

  private focusPhone() {
    const host: HTMLElement | undefined = this.phoneField()?.nativeElement;
    host?.querySelector<HTMLInputElement>('input[type="tel"]')?.focus();
  }

  private requestError(error: unknown, fallback: string) {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 429) return 'Too many attempts. Wait a few minutes before trying again.';
    if (error.status === 0) return 'We could not reach Hyperlane. Check your connection and try again.';
    const code = error.error?.code;
    return Object.prototype.hasOwnProperty.call(otpErrors, code) ? otpErrors[code] : fallback;
  }

  private openWorkspace() {
    const returnTo = this.route.snapshot.queryParamMap.get('returnTo') ?? '';
    const destination = /^\/(trips(?:\/[1-9]\d{0,9})?|profile)$/.test(returnTo) ? returnTo : '/trips';
    return this.router.navigateByUrl(destination, { replaceUrl: true });
  }
}
