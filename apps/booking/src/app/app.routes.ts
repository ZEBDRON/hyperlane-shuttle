import { KioskPage } from './kiosk';
import { Route } from '@angular/router';
import { ShuttleAuthPage } from '@hyperlane-shuttle/shuttle-auth';

export const appRoutes: Route[] = [
  { path: 'kiosk', component: KioskPage },
  { path: '', component: ShuttleAuthPage, data: { roles: ['customer', 'hotel', 'corporate'], register: true } },
];
