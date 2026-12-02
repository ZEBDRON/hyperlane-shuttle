import { KioskPage } from './kiosk';
import { inject } from '@angular/core';
import { Route, Router } from '@angular/router';
import { AccountPage } from './account-page';
import { resolveAccountSession } from './account-session';

const loadBookingPage = () => import('./booking-page').then(module => module.BookingPage);

export const appRoutes: Route[] = [
  { path: 'help', loadComponent: () => import('./help-page').then(module => module.HelpPage), title: 'Help | Hyperlane Shuttle' },
  { path: 'kiosk', component: KioskPage },
  { path: 'account/create', redirectTo: 'login/create', pathMatch: 'full' },
  { path: 'login/create', component: AccountPage, resolve: { profile: resolveAccountSession }, data: { register: true, publicAuth: true }, title: 'Create an Account | Hyperlane Shuttle' },
  { path: 'login', component: AccountPage, resolve: { profile: resolveAccountSession }, data: { publicAuth: true }, title: 'Sign in | Hyperlane Shuttle' },
  { path: 'account', component: AccountPage, resolve: { profile: resolveAccountSession }, title: 'My Account | Hyperlane Shuttle' },
  { path: 'shuttle/book', loadComponent: loadBookingPage, title: 'Book Airport Shuttle | Hyperlane Solutions' },
  { path: 'index.html', pathMatch: 'full', redirectTo: '' },
  {
    path: '',
    pathMatch: 'full',
    title: 'Hyperlane Solutions – Reliable Logistics & Deliveries',
    loadComponent: () => import('./portal-home/portal-home').then(module => module.PortalHome),
    // Previously issued checkout links can still return to the old booking URL.
    canActivate: [route => {
      const booking = route.queryParamMap.get('booking');
      return booking && /^[1-9]\d{0,9}$/.test(booking)
        ? inject(Router).createUrlTree(['/shuttle/book'], { queryParams: route.queryParams })
        : true;
    }],
  },
];
