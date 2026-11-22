import { KioskPage } from './kiosk';
import { Route } from '@angular/router';
import { AccountPage } from './account-page';
import { resolveAccountSession } from './account-session';
import { bookingTitle, bookingDescription } from './page-metadata';

const loadBookingPage = () => import('./booking-page').then(module => module.BookingPage);

export const appRoutes: Route[] = [
  { path: 'help', loadComponent: () => import('./help-page').then(module => module.HelpPage), title: 'Northwest BC Shuttle Help | Hyperlane', data: { description: 'Get help with Hyperlane airport shuttle bookings, pickups and payments for travel between Terrace airport, Kitimat and Prince Rupert, British Columbia.' } },
  { path: 'kiosk', component: KioskPage, title: 'Terrace Airport Shuttle Kiosk | Hyperlane', data: { description: 'Book a Hyperlane shuttle from Terrace airport to Kitimat or Prince Rupert, British Columbia, using the airport kiosk.' } },
  { path: 'account/create', redirectTo: 'login/create', pathMatch: 'full' },
  { path: 'login/create', component: AccountPage, resolve: { profile: resolveAccountSession }, data: { register: true, publicAuth: true, description: 'Create your Hyperlane Shuttle account to book and manage airport transfers between Terrace airport, Kitimat and Prince Rupert in Northwest BC.' }, title: 'Create a Northwest BC Shuttle Account | Hyperlane' },
  { path: 'login', component: AccountPage, resolve: { profile: resolveAccountSession }, data: { publicAuth: true, description: 'Sign in to manage your Hyperlane airport shuttle bookings for Terrace, Kitimat and Prince Rupert in Northwest British Columbia.' }, title: 'Northwest BC Shuttle Sign In | Hyperlane' },
  { path: 'account', component: AccountPage, resolve: { profile: resolveAccountSession }, title: 'My Northwest BC Shuttle Bookings | Hyperlane', data: { description: 'View and manage your Hyperlane shuttle bookings, saved passengers and profile for trips between Terrace airport, Kitimat and Prince Rupert, BC.' } },
  { path: 'shuttle/book', loadComponent: loadBookingPage, title: bookingTitle, data: { description: bookingDescription } },
  { path: '', pathMatch: 'full', loadComponent: loadBookingPage, title: bookingTitle, data: { description: bookingDescription } },
];
