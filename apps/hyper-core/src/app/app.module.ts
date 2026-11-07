import { Module } from '@nestjs/common';
import { AuthModule } from './modules/auth/auth.module';
import { AppController } from './app.controller';
import { ConfigurationModule } from './shared/configuration/configuration.module';
import { DatabaseModule } from './shared/database/database.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { NotificationsModule } from './modules/notifications/notifications.module';

@Module({
  imports: [ConfigurationModule, DatabaseModule, NotificationsModule, AuthModule, CatalogModule, BookingsModule, PaymentsModule],
  controllers: [AppController],
})
export class AppModule {}
