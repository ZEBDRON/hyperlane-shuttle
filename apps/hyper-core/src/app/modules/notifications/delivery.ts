import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Configuration } from '../../shared/configuration/configuration';
export interface Notification { channel: 'email' | 'sms' | 'whatsapp'; recipient: string; template: string; parameters: Record<string, string> }
export abstract class NotificationProvider { abstract send(message: Notification, dedupeKey: string): Promise<void>; }
@Injectable()
export class RestrictedNotificationProvider extends NotificationProvider {
  constructor(private readonly config: ConfigService) { super(); }
  async send(message: Notification) {
    const policy = this.config.getOrThrow<Configuration['notifications']>('notifications');
    const allowed = message.channel === 'email' ? policy.emails : policy.phones;
    if (policy.sandbox && !allowed.includes(message.recipient)) throw new Error('Recipient blocked by sandbox policy');
    // No silently successful fake deliveries. Provider integrations are Phase 8.
    throw new Error('Notification transport is not configured');
  }
}
