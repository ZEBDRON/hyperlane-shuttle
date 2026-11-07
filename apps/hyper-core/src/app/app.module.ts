import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ConfigurationModule } from './shared/configuration/configuration.module';
import { DatabaseModule } from './shared/database/database.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { NotificationsModule } from './modules/notifications/notifications.module';

@Module({
  imports: [ConfigurationModule, DatabaseModule, NotificationsModule, CatalogModule],
  controllers: [AppController],
})
export class AppModule {}
