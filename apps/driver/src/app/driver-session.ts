import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { CanActivateFn, RedirectCommand, Router } from '@angular/router';
import { ShuttleAuthClient } from '@hyperlane-shuttle/shuttle-auth/client';

@Injectable({ providedIn: 'root' })
export class DriverSession {
  private readonly auth = inject(ShuttleAuthClient);

  async profile() {
    try {
      const profile = await this.auth.me();
      return profile.role === 'driver' ? profile : null;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) return null;
      throw error;
    }
  }
}

export const requireDriver: CanActivateFn = async (_route, state) => {
  const session = inject(DriverSession);
  const router = inject(Router);
  const queryParams: Record<string, string> = { returnTo: state.url };
  try {
    if (await session.profile()) return true;
  } catch {
    queryParams['unavailable'] = '1';
  }
  return new RedirectCommand(router.createUrlTree(['/login'], { queryParams }), { replaceUrl: true });
};
