import { MessageService } from 'primeng/api';
import { provideHttpClient } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { HYPER_CORE_API_BASE } from '@hyperlane-shuttle/shuttle-auth';
import { environment } from '../environments/environment';
import { appRoutes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    MessageService,
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(),
    provideRouter(appRoutes),
    { provide: HYPER_CORE_API_BASE, useValue: environment.apiBaseURL },
  ]
};
