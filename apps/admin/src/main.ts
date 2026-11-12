import '@hyperlane-shuttle/shuttle-auth/ngx-bootstrap-compat';
import { bootstrapApplication } from '@angular/platform-browser';

// Load phone-input dependencies only after the dropdown compatibility API is installed.
Promise.all([import('./app/app.config'), import('./app/app')])
  .then(([{ appConfig }, { App }]) => bootstrapApplication(App, appConfig))
  .catch(console.error);
