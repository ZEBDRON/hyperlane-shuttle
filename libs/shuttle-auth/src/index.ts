import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, Injectable, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { AccountProfile, AuthSession, Page, UserRole } from '@hyperlane-shuttle/api-contracts';

interface BookingSummary {
  id: string;
  bookingNumber: string;
  status: string;
}

@Injectable({ providedIn: 'root' })
export class ShuttleAuthClient {
  private readonly http = inject(HttpClient);
  private readonly options = { withCredentials: true };
  private csrfToken?: string;

  me() {
    return firstValueFrom(this.http.get<AccountProfile>('/api/v1/auth/me', this.options));
  }

  bookings() {
    return firstValueFrom(this.http.get<Page<BookingSummary>>('/api/v1/bookings', this.options));
  }

  async mutate<T>(path: string, body: unknown, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
    this.csrfToken ??= (await firstValueFrom(this.http.get<{ csrfToken: string }>('/api/v1/auth/csrf', this.options))).csrfToken;
    try {
      return await firstValueFrom(this.http.request<T>(method, '/api/v1/auth/' + path, {
        ...this.options, body, headers: { 'X-CSRF-Token': this.csrfToken },
      }));
    } catch (error) {
      this.csrfToken = undefined;
      throw error;
    }
  }

  async authenticate(path: 'login' | 'otp/verify' | 'me/password', body: unknown) {
    const session = await this.mutate<AuthSession>(path, body, path === 'me/password' ? 'PUT' : 'POST');
    this.csrfToken = session.csrfToken;
    return session.profile;
  }

  async logout() {
    await this.mutate('logout', {});
    this.csrfToken = undefined;
  }
}

@Component({
  selector: 'shuttle-auth-page',
  imports: [FormsModule],
  template: `
    <main>
      <h1>Hyperlane Shuttle</h1>
      @if (profile(); as account) {
        <h2>Welcome, {{ account.fullName }}</h2>
        <button type="button" (click)="logout()" [disabled]="busy()">Sign out</button>
        <h2>Bookings</h2>
        <ul>
          @for (booking of bookings(); track booking.id) {
            <li>{{ booking.bookingNumber }} · {{ booking.status }}</li>
          } @empty {
            <li>No bookings to display.</li>
          }
        </ul>
      } @else {
        <h2>{{ mode() === 'register' ? 'Create an account' : 'Sign in' }}</h2>
        <div>
          <button type="button" (click)="select('password')" [disabled]="busy()">Password</button>
          <button type="button" (click)="select('otp')" [disabled]="busy()">One-time code</button>
          @if (allowRegistration) {
            <button type="button" (click)="select('register')" [disabled]="busy()">Create account</button>
          }
        </div>
        <form (ngSubmit)="submit()">
          @if (mode() === 'otp') {
            @if (challengeId) {
              <label>Verification code <input name="code" [(ngModel)]="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>
              <button type="button" (click)="select('otp')" [disabled]="busy()">Request another code</button>
            } @else {
              <label>Send code by
                <select name="channel" [(ngModel)]="channel">
                  <option value="email">Email</option>
                  <option value="phone">SMS</option>
                </select>
              </label>
              <label>{{ channel === 'email' ? 'Email address' : 'Phone number' }}
                <input name="identifier" [(ngModel)]="identifier" [type]="channel === 'email' ? 'email' : 'tel'" required>
              </label>
            }
          } @else {
            @if (mode() === 'register') {
              <label>Full name <input name="fullName" [(ngModel)]="fullName" autocomplete="name" required></label>
              <label>Phone <input name="phone" [(ngModel)]="phone" type="tel" autocomplete="tel" required></label>
            }
            <label>Email <input name="email" [(ngModel)]="email" type="email" autocomplete="username" required></label>
            <label>Password <input name="password" [(ngModel)]="password" type="password"
              [attr.autocomplete]="mode() === 'register' ? 'new-password' : 'current-password'" required></label>
          }
          <button type="submit" [disabled]="busy()">
            {{ mode() === 'register' ? 'Create account' : mode() === 'otp' && !challengeId ? 'Send code' : 'Sign in' }}
          </button>
        </form>
      }
      @if (message()) { <p role="status">{{ message() }}</p> }
    </main>
  `,
  styles: [`main { max-width: 32rem; margin: 2rem auto; padding: 1rem; } form, label { display: grid; gap: .5rem; margin: .75rem 0; } button { margin-right: .4rem; }`],
})
export class ShuttleAuthPage implements OnInit {
  private readonly client = inject(ShuttleAuthClient);
  private readonly data = inject(ActivatedRoute).snapshot.data;
  readonly allowRegistration = this.data['register'] === true;
  readonly profile = signal<AccountProfile | null>(null);
  readonly bookings = signal<BookingSummary[]>([]);
  readonly message = signal('');
  readonly busy = signal(false);
  readonly mode = signal<'password' | 'otp' | 'register'>('password');
  channel: 'email' | 'phone' = 'email';
  challengeId = '';
  code = '';
  identifier = '';
  email = '';
  password = '';
  fullName = '';
  phone = '';

  async ngOnInit() {
    this.busy.set(true);
    try {
      const account = await this.client.me();
      await this.show(account);
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401)) this.message.set('Could not load your session.');
    } finally {
      this.busy.set(false);
    }
  }

  select(mode: 'password' | 'otp' | 'register') {
    this.mode.set(mode);
    this.challengeId = this.code = this.password = '';
    this.message.set('');
  }

  async submit() {
    this.busy.set(true);
    this.message.set('');
    try {
      if (this.mode() === 'register') {
        await this.client.mutate('register', { email: this.email, password: this.password, fullName: this.fullName, phone: this.phone });
        this.select('password');
        this.message.set('Account created. Sign in to continue.');
      } else if (this.mode() === 'otp' && !this.challengeId) {
        const response = await this.client.mutate<{ challengeId: string }>('otp/request', { channel: this.channel, identifier: this.identifier });
        this.challengeId = response.challengeId;
        this.message.set('If the account is eligible, a code will arrive shortly.');
      } else {
        const account = this.mode() === 'otp'
          ? await this.client.authenticate('otp/verify', { challengeId: this.challengeId, code: this.code })
          : await this.client.authenticate('login', { email: this.email, password: this.password });
        this.password = this.code = '';
        await this.show(account);
      }
    } catch (error) {
      this.message.set(error instanceof HttpErrorResponse && error.status === 429 ? 'Too many attempts. Try again later.' :
        'The request could not be completed. Check your details and try again.');
    } finally {
      this.busy.set(false);
    }
  }

  async logout() {
    this.busy.set(true);
    try {
      await this.client.logout();
      this.profile.set(null);
      this.bookings.set([]);
      this.select('password');
    } catch {
      this.message.set('Could not sign out. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  private async show(account: AccountProfile) {
    const roles = this.data['roles'] as UserRole[];
    if (!roles.includes(account.role)) {
      this.profile.set(null);
      this.message.set('This account does not have access to this app.');
      return;
    }
    this.profile.set(account);
    this.bookings.set((await this.client.bookings()).items);
  }
}
