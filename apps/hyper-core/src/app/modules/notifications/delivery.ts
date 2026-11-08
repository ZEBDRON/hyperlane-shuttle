import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as nodemailer from 'nodemailer';
import { Configuration } from '../../shared/configuration/configuration';

export interface Notification {
  channel: 'email' | 'sms' | 'whatsapp';
  recipient: string;
  template: string;
  parameters: { subject: string; text: string };
}
export abstract class NotificationProvider {
  abstract send(message: Notification, dedupeKey: string): Promise<void>;
}

export function phoneAddress(value: string) {
  const digits = value.replace(/[\s().-]/g, '');
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^1\d{10}$/.test(digits)) return '+' + digits;
  if (/^\d{10}$/.test(digits)) return '+1' + digits;
}

@Injectable()
export class RestrictedNotificationProvider extends NotificationProvider {
  constructor(private readonly config: ConfigService) { super(); }

  async send(message: Notification, dedupeKey: string) {
    const policy = this.config.getOrThrow<Configuration['notifications']>('notifications');
    const { smtp, twilio } = this.config.getOrThrow<Configuration['otp']>('otp');
    const { subject, text } = message.parameters;
    const email = message.channel === 'email';
    const recipient = email ? message.recipient.trim().toLowerCase() : phoneAddress(message.recipient);
    if (!recipient || (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient))) throw new Error('Invalid notification recipient');
    const allowed = email ? policy.emails.map(value => value.trim().toLowerCase()) : policy.phones.map(phoneAddress);
    if (policy.sandbox && !allowed.includes(recipient)) throw new Error('Recipient blocked by sandbox policy');

    switch (message.channel) {
      case 'email': {
        if (!smtp.host || !smtp.from) throw new Error('SMTP is not configured');
        const transport = nodemailer.createTransport({
          host: smtp.host, port: smtp.port, secure: smtp.encryption === 'tls',
          requireTLS: smtp.encryption === 'starttls', ignoreTLS: smtp.encryption === 'none',
          auth: smtp.username && smtp.password ? { user: smtp.username, pass: smtp.password } : undefined,
          connectionTimeout: smtp.timeoutMs, greetingTimeout: smtp.timeoutMs, socketTimeout: smtp.timeoutMs,
        });
        const messageId = createHash('sha256').update(dedupeKey).digest('hex');
        const result = await transport.sendMail({
          from: { name: smtp.fromName ?? 'Hyperlane', address: smtp.from },
          to: recipient, subject, text, messageId: `<${messageId}@hyperlane.ca>`,
        });
        if (!result.accepted?.length) throw new Error('SMTP did not accept recipient');
        return;
      }
      case 'sms': {
        if (!twilio.sid || !/^AC[a-f0-9]{32}$/i.test(twilio.sid) || !twilio.token || !(twilio.service || twilio.sender)) {
          throw new Error('Twilio is not configured');
        }
        const body = new URLSearchParams({ To: recipient, Body: text });
        body.set(twilio.service ? 'MessagingServiceSid' : 'From', twilio.service || twilio.sender);
        await this.post(`https://api.twilio.com/2010-04-01/Accounts/${twilio.sid}/Messages.json`,
          'Basic ' + Buffer.from(`${twilio.sid}:${twilio.token}`).toString('base64'), body);
        return;
      }
      case 'whatsapp': {
        const wa = policy.whatsapp;
        if (!wa) throw new Error('WhatsApp is not configured');
        await this.post(`https://graph.facebook.com/${wa.version}/${wa.numberId}/messages`, 'Bearer ' + wa.token,
          JSON.stringify({ messaging_product: 'whatsapp', to: recipient.slice(1), type: 'template',
            template: { name: wa.template, language: { code: wa.language }, components: [
              { type: 'body', parameters: [{ type: 'text', text: text.replace(/\s+/g, ' ').trim() }] },
            ] } }));
        return;
      }
      default: throw new Error('Unsupported notification channel');
    }
  }

  private async post(url: string, authorization: string, body: URLSearchParams | string) {
    const response = await fetch(url, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: authorization, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) } });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Notification provider did not accept the request');
  }
}
