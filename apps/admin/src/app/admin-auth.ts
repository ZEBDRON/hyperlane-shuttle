import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { AccountProfile, AuthSession } from '@hyperlane-shuttle/api-contracts';
import { HYPER_CORE_API_BASE } from '@hyperlane-shuttle/shuttle-auth';

@Injectable({ providedIn: 'root' })
export class AdminAuthClient {
  private readonly http = inject(HttpClient);
  private readonly base = inject(HYPER_CORE_API_BASE);
  private readonly options = { withCredentials: true };
  private csrfToken?: string;
  private csrfRequest?: Promise<string>;

  me() {
    return firstValueFrom(this.http.get<AccountProfile>(this.base + '/admin/auth/me', this.options));
  }

  async authenticate(path: 'login', body: { email: string; password: string }) {
    const session = await this.write<AuthSession>('/admin/auth/' + path, body, 'POST');
    this.csrfToken = session.csrfToken;
    return session.profile;
  }

  googleOptions() {
    return firstValueFrom(this.http.get<{ enabled: boolean }>(this.base + '/admin/auth/google', this.options));
  }

  startGoogle() {
    return this.write<{ url: string }>('/admin/auth/google/start', {}, 'POST');
  }

  async finishGoogle(code: string, state: string) {
    const session = await this.write<AuthSession>('/admin/auth/google/callback', { code, state }, 'POST');
    this.csrfToken = session.csrfToken;
    return session.profile;
  }

  async logout() {
    await this.write('/admin/auth/logout', {}, 'POST');
    this.csrfToken = undefined;
  }

  async write<T>(path: string, body: unknown, method: 'POST' | 'PUT' | 'PATCH'): Promise<T> {
    if (!path.startsWith('/admin/') || path.includes('..')) throw new Error('Admin API path required');
    const send = async () => firstValueFrom(this.http.request<T>(method, this.base + path, {
      ...this.options, body, headers: { 'X-CSRF-Token': await this.token() },
    }));
    try { return await send(); }
    catch (error) {
      this.csrfToken = undefined;
      // Only this middleware error proves that the action did not execute.
      if (error instanceof HttpErrorResponse && error.status === 403 && error.error?.code === 'CSRF_INVALID') return send();
      throw error;
    }
  }

  private async token() {
    if (this.csrfToken) return this.csrfToken;
    this.csrfRequest ??= firstValueFrom(this.http.get<{ csrfToken: string }>(this.base + '/admin/auth/csrf', this.options))
      .then(result => this.csrfToken = result.csrfToken);
    try { return await this.csrfRequest; }
    finally { this.csrfRequest = undefined; }
  }
}
