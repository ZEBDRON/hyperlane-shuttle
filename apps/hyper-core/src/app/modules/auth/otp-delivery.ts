import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { Configuration } from '../../shared/configuration/configuration';
import { OtpChannel } from './auth.dto';
import { FileLogger } from '../../shared/logging/file-logger';

@Injectable()
export class OtpDelivery {
  private readonly logger = FileLogger.fromEnvironment('api');
  constructor(private readonly config: ConfigService) {}

  async send(channel: OtpChannel, recipient: string, code: string) {
    const { smtp, twilio, ttl } = this.config.getOrThrow<Configuration['otp']>('otp');
    const message = `Your Hyperlane Shuttle code is ${code}. It expires in ${ttl} seconds.`;
    if (channel === 'email') {
      if (!smtp.host || !smtp.from) {
        this.logger.event('warn', 'otp_delivery_skipped', { channel, reason: 'smtp_not_configured' });
        return false;
      }
      const transport = nodemailer.createTransport({
        host: smtp.host, port: smtp.port, secure: smtp.encryption === 'tls',
        requireTLS: smtp.encryption === 'starttls', ignoreTLS: smtp.encryption === 'none',
        auth: smtp.username && smtp.password ? { user: smtp.username, pass: smtp.password } : undefined,
        connectionTimeout: smtp.timeoutMs, greetingTimeout: smtp.timeoutMs, socketTimeout: smtp.timeoutMs,
      });
      await transport.sendMail({ from: { name: smtp.fromName ?? 'Hyperlane', address: smtp.from }, to: recipient,
        subject: 'Hyperlane Shuttle verification code', text: message });
      this.logger.event('info', 'otp_delivery_accepted', { channel });
      return true;
    }
    if (!twilio.sid || !/^AC[a-f0-9]{32}$/i.test(twilio.sid) || !twilio.token || !(twilio.service || twilio.sender)) {
      this.logger.event('warn', 'otp_delivery_skipped', { channel, reason: 'twilio_not_configured' });
      return false;
    }
    const body = new URLSearchParams({ To: recipient, Body: message });
    body.set(twilio.service ? 'MessagingServiceSid' : 'From', twilio.service || twilio.sender);
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilio.sid}/Messages.json`, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Basic ' + Buffer.from(`${twilio.sid}:${twilio.token}`).toString('base64') },
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { code?: unknown } | null;
      this.logger.event('warn', 'otp_delivery_rejected', {
        channel, status: response.status,
        providerCode: typeof failure?.code === 'number' ? failure.code : undefined,
      });
      throw new Error('OTP SMS delivery failed');
    }
    await response.body?.cancel();
    this.logger.event('info', 'otp_delivery_accepted', { channel, status: response.status });
    return true;
  }
}
