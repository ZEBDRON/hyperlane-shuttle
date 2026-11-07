import { Route } from '@angular/router';
import { ShuttleAuthPage } from '@hyperlane-shuttle/shuttle-auth';

export const appRoutes: Route[] = [
  { path: '', component: ShuttleAuthPage, data: { roles: ['super_admin', 'airport_admin', 'dispatcher', 'read_only'], register: false } },
];
