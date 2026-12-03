// Install the legacy dropdown API before the router loads the phone picker.
import '@hyperlane-shuttle/shuttle-auth/ngx-bootstrap-compat';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) =>
  console.error(err)
);
