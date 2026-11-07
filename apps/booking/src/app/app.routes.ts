import { Route } from '@angular/router';
import { ShuttleAuthPage } from '@hyperlane-shuttle/shuttle-auth';

export const appRoutes: Route[] = [
  { path: '', component: ShuttleAuthPage, data: { roles: ['customer', 'hotel', 'corporate'], register: true } },
];
