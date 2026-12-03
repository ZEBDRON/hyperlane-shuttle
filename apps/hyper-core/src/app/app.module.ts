import { Module } from '@nestjs/common';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { AppController } from './app.controller';
import { ConfigurationModule } from './shared/configuration/configuration.module';
import { DatabaseModule } from './shared/database/database.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { DriverModule } from './modules/driver/driver.module';

@Module({
  imports: [ConfigurationModule, DatabaseModule, NotificationsModule, AdminModule, AuthModule, CatalogModule, BookingsModule, PaymentsModule, DriverModule],
  controllers: [AppController],
})
export class AppModule {}
