import { KioskPage } from './kiosk';
import { Route } from '@angular/router';
import { ShuttleAuthPage } from '@hyperlane-shuttle/shuttle-auth';

const loadBookingPage = () => import('./booking-page').then(module => module.BookingPage);

export const appRoutes: Route[] = [
  { path: 'kiosk', component: KioskPage },
  { path: 'account', component: ShuttleAuthPage, data: { roles: ['customer', 'hotel', 'corporate'], register: true } },
  { path: 'shuttle/book', loadComponent: loadBookingPage },
  { path: '', pathMatch: 'full', loadComponent: loadBookingPage },
];
