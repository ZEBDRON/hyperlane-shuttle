import { Module } from '@nestjs/common';
import { AdminGoogleAuth } from './admin-google-auth';
import { AuthModule } from '../auth/auth.module';
import { BookingsModule } from '../bookings/bookings.module';
import { CatalogModule } from '../catalog/catalog.module';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminAccountsService } from './admin-accounts.service';
import { AdminAuthController } from './admin-auth.controller';
import { AdminBookingsController } from './admin-bookings.controller';
import { AdminBookingsService } from './admin-bookings.service';
import { AdminCatalogController } from './admin-catalog.controller';
import { AdminDashboardController } from './admin-dashboard.controller';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminDriversController } from './admin-drivers.controller';

@Module({
  imports: [AuthModule, BookingsModule, CatalogModule],
  controllers: [AdminAuthController, AdminBookingsController, AdminCatalogController, AdminDashboardController, AdminDriversController, AdminAccountsController],
  providers: [AdminGoogleAuth, AdminBookingsService, AdminDashboardService, AdminAccountsService],
})
export class AdminModule {}
