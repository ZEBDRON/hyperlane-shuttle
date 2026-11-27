import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Request } from 'express';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { Configuration } from '../../shared/configuration/configuration';
import { AuthService } from '../auth/auth.service';

declare module 'express-session' {
  interface SessionData {
    adminGoogle?: { state: string; verifier: string; expires: number };
  }
}

export class GoogleCallbackInput {
  @IsString() @MinLength(1) @MaxLength(4096) code!: string;
  @IsString() @MinLength(1) @MaxLength(128) state!: string;
}

@Injectable()
export class AdminGoogleAuth {
  constructor(private readonly config: ConfigService, private readonly auth: AuthService) {}

  enabled() { return !!this.config.get<Configuration['adminGoogle']>('adminGoogle'); }

  private settings() {
    const settings = this.config.get<Configuration['adminGoogle']>('adminGoogle');
    if (!settings) throw new ServiceUnavailableException('Google sign-in is not configured');
    return settings;
  }

  async start(request: Request) {
    const settings = this.settings();
    await this.auth.limitAdminGoogle(request);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    request.session.adminGoogle = { state, verifier, expires: Date.now() + 5 * 60000 };
    await new Promise<void>((resolve, reject) => request.session.save(error => error ? reject(error) : resolve()));
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: settings.clientId, redirect_uri: settings.redirectUri,
      response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
    return { url: url.toString() };
  }

  async finish(request: Request, input: GoogleCallbackInput) {
    const settings = this.settings();
    await this.auth.limitAdminGoogle(request);
    const pending = request.session.adminGoogle;
    delete request.session.adminGoogle;
    await new Promise<void>((resolve, reject) => request.session.save(error => error ? reject(error) : resolve()));
    if (!pending || pending.expires <= Date.now() || typeof input.state !== 'string' ||
      Buffer.byteLength(input.state) !== Buffer.byteLength(pending.state) ||
      !timingSafeEqual(Buffer.from(input.state), Buffer.from(pending.state))) {
      throw new UnauthorizedException('Google sign-in expired. Please try again.');
    }
    let identity: { sub?: string; email?: string; email_verified?: boolean; hd?: string };
    try {
      // Only exchange a code bound to this browser and OAuth client. Never accept
      // access tokens or decoded identity claims supplied by the frontend.
      const exchange = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret,
          redirect_uri: settings.redirectUri, grant_type: 'authorization_code', code: input.code, code_verifier: pending.verifier }),
      });
      if (!exchange.ok) throw new Error('Google code exchange rejected');
      const tokens = await exchange.json() as { access_token?: string; token_type?: string };
      if (!tokens.access_token || tokens.token_type?.toLowerCase() !== 'bearer') throw new Error('Missing Google access token');
      // Obtain identity directly from Google's authenticated HTTPS userinfo API.
      // No Google tokens are returned to the browser or persisted in the session.
      const userinfo = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      if (!userinfo.ok) throw new Error('Google identity rejected');
      identity = await userinfo.json() as typeof identity;
    } catch {
      throw new UnauthorizedException('Google sign-in could not be verified. Please try again.');
    }
    // Google must be authoritative for the verified Gmail or Workspace address.
    if (!identity || typeof identity.sub !== 'string' || !identity.sub || identity.email_verified !== true ||
      typeof identity.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email) ||
      (!identity.email.toLowerCase().endsWith('@gmail.com') && !(typeof identity.hd === 'string' && identity.hd))) {
      throw new UnauthorizedException('Use a verified Gmail or Google Workspace admin account.');
    }
    if (['staging', 'production'].includes(this.config.get<string>('appEnv') ?? '') &&
        identity.email.toLowerCase().endsWith('@hyperlane.ca') && identity.hd?.toLowerCase() !== 'hyperlane.ca') {
      throw new UnauthorizedException('Use your hyperlane.ca Google Workspace account.');
    }
    return this.auth.loginGoogleAdmin(request, identity.email);
  }
}
