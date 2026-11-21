import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { Request, Response } from 'express';
import { Configuration } from '../../shared/configuration/configuration';
import { AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { LoginInput } from '../auth/auth.dto';
import { AuthService } from '../auth/auth.service';
import { AdminGoogleAuth, GoogleCallbackInput } from './admin-google-auth';
import { ADMIN_ROLES } from './admin.roles';

@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly auth: AuthService, private readonly config: ConfigService, private readonly google: AdminGoogleAuth) {}

  @Get('csrf')
  csrf(@Req() request: Request) {
    request.session.csrfToken ??= randomBytes(32).toString('hex');
    return { csrfToken: request.session.csrfToken };
  }

  @Post('login')
  @HttpCode(200)
  login(@Req() request: Request, @Body() input: LoginInput) {
    // Check the role before rotating or authenticating the session.
    return this.auth.login(request, input, ADMIN_ROLES);
  }

  @Get('google')
  googleOptions() { return { enabled: this.google.enabled() }; }

  @Post('google/start')
  @HttpCode(200)
  googleStart(@Req() request: Request) { return this.google.start(request); }

  @Post('google/callback')
  @HttpCode(200)
  googleCallback(@Req() request: Request, @Body() input: GoogleCallbackInput) {
    return this.google.finish(request, input);
  }

  @Get('me')
  @UseGuards(SessionGuard, RolesGuard)
  @Roles(...ADMIN_ROLES)
  me(@Req() request: AuthenticatedRequest) {
    return request.principal;
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard, RolesGuard)
  @Roles(...ADMIN_ROLES)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request);
    const { name, secure, sameSite } = this.config.getOrThrow<Configuration['session']>('session');
    response.clearCookie(name, { path: '/', httpOnly: true, secure, sameSite });
  }
}
