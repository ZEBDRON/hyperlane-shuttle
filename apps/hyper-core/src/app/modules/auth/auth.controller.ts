import { Body, Controller, Get, HttpCode, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { Configuration } from '../../shared/configuration/configuration';
import { type AuthenticatedRequest, SessionGuard } from '../../shared/http/security';
import { CustomerRegisterInput, DriverOtpRequestInput, LoginInput, OtpRequestInput, OtpVerifyInput, PasswordInput, ProfileInput, RegisterInput } from './auth.dto';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly config: ConfigService) {}

  @Post('register')
  register(@Req() request: Request, @Body() input: RegisterInput) {
    return this.auth.register(input, request.ip ?? '');
  }

  @Post('login')
  @HttpCode(200)
  login(@Req() request: Request, @Body() input: LoginInput) {
    return this.auth.login(request, input);
  }

  @Post('register/customer')
  @HttpCode(202)
  registerCustomer(@Req() request: Request, @Body() input: CustomerRegisterInput) {
    return this.auth.registerCustomer(request, input);
  }

  @Post('otp/request')
  @HttpCode(202)
  requestOtp(@Req() request: Request, @Body() input: OtpRequestInput) {
    return this.auth.requestOtp(request, input);
  }

  @Post('otp/cancel')
  @HttpCode(204)
  cancelOtp(@Req() request: Request) {
    return this.auth.cancelOtp(request);
  }

  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Req() request: Request, @Body() input: OtpVerifyInput) {
    return this.auth.verifyOtp(request, input);
  }

  @Post('driver/otp/request')
  @HttpCode(202)
  requestDriverOtp(@Req() request: Request, @Body() input: DriverOtpRequestInput) {
    return this.auth.requestOtp(request, { channel: 'phone', identifier: input.identifier }, true);
  }

  @Post('driver/otp/verify')
  @HttpCode(200)
  verifyDriverOtp(@Req() request: Request, @Body() input: OtpVerifyInput) {
    return this.auth.verifyOtp(request, input, true);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request);
    const { name, secure, sameSite } = this.config.getOrThrow<Configuration['session']>('session');
    response.clearCookie(name, { path: '/', httpOnly: true, secure, sameSite });
  }

  @Get('me')
  @UseGuards(SessionGuard)
  me(@Req() request: AuthenticatedRequest) {
    return request.principal;
  }

  @Put('me')
  @UseGuards(SessionGuard)
  update(@Req() request: AuthenticatedRequest, @Body() input: ProfileInput) {
    return this.auth.updateProfile(request.principal.id, input);
  }

  @Put('me/password')
  @UseGuards(SessionGuard)
  password(@Req() request: AuthenticatedRequest, @Body() input: PasswordInput) {
    return this.auth.changePassword(request, request.principal.id, input);
  }
}
