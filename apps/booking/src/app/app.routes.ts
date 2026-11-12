import { KioskPage } from './kiosk';
import { Route } from '@angular/router';
import { AccountPage } from './account-page';

const loadBookingPage = () => import('./booking-page').then(module => module.BookingPage);

export const appRoutes: Route[] = [
  { path: 'kiosk', component: KioskPage },
  { path: 'account/create', component: AccountPage, data: { register: true }, title: 'Create an Account | Hyperlane Shuttle' },
  { path: 'account', component: AccountPage, title: 'Sign in | Hyperlane Shuttle' },
  { path: 'shuttle/book', loadComponent: loadBookingPage },
  { path: '', pathMatch: 'full', loadComponent: loadBookingPage },
];
