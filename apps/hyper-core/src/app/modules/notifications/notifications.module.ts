import { Module } from '@nestjs/common';
import { NotificationProvider, RestrictedNotificationProvider } from './delivery';
@Module({ providers: [{ provide: NotificationProvider, useClass: RestrictedNotificationProvider }], exports: [NotificationProvider] })
export class NotificationsModule {}
