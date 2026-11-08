import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DispatchController } from './dispatch.controller';
import { NotificationProvider, RestrictedNotificationProvider } from './delivery';
@Module({ imports: [AuthModule], controllers: [DispatchController], providers: [{ provide: NotificationProvider, useClass: RestrictedNotificationProvider }], exports: [NotificationProvider] })
export class NotificationsModule {}
