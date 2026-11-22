import { MessageService } from 'primeng/api';
import { provideHttpClient } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withInMemoryScrolling, TitleStrategy } from '@angular/router';
import { HYPER_CORE_API_BASE } from '@hyperlane-shuttle/shuttle-auth';
import { environment } from '../environments/environment';
import { appRoutes } from './app.routes';
import { BookingPageMetadata } from './page-metadata';

export const appConfig: ApplicationConfig = {
  providers: [
    MessageService,
    { provide: TitleStrategy, useClass: BookingPageMetadata },
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(),
    provideRouter(appRoutes, withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' })),
    { provide: HYPER_CORE_API_BASE, useValue: environment.apiBaseURL },
  ]
};
