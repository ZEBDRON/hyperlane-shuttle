import { Route } from '@angular/router';
import { requireDriver } from './driver-session';
import { DriverWorkspace } from './driver-workspace';

export const appRoutes: Route[] = [
  { path: 'login', loadComponent: () => import('./driver-login').then(module => module.DriverLogin), title: 'Driver sign in | Hyperlane' },
  { path: 'trips', component: DriverWorkspace, canActivate: [requireDriver], title: 'My trips | Hyperlane Driver' },
  { path: 'trips/:tripId', component: DriverWorkspace, canActivate: [requireDriver], title: 'Trip details | Hyperlane Driver' },
  { path: 'profile', component: DriverWorkspace, canActivate: [requireDriver], data: { profile: true }, title: 'My profile | Hyperlane Driver' },
  { path: '', pathMatch: 'full', redirectTo: 'trips' },
  { path: '**', redirectTo: 'trips' },
];
