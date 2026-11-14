import { HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { RedirectCommand, ResolveFn, Router } from '@angular/router';
import type { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient, ToastService } from '@hyperlane-shuttle/shuttle-auth';

export const resolveAccountSession: ResolveFn<AccountProfile | null> = async route => {
  const auth = inject(ShuttleAuthClient);
  const router = inject(Router);
  const toast = inject(ToastService);
  const publicAuth = route.data['publicAuth'] === true;
  let profile: AccountProfile;
  try {
    profile = await auth.me();
  } catch (error) {
    if (!(error instanceof HttpErrorResponse && error.status === 401)) {
      toast.error('We could not load your session. Please try again.');
    }
    return publicAuth ? null : new RedirectCommand(
      router.createUrlTree(['/login'], { queryParams: route.queryParams }), { replaceUrl: true },
    );
  }
  return publicAuth ? new RedirectCommand(
    router.createUrlTree(['/account'], { queryParams: route.queryParams }), { replaceUrl: true },
  ) : profile;
};
