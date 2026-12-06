import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AccountProfile, UserRole } from '@hyperlane-shuttle/api-contracts';
import { AuthService } from '../../modules/auth/auth.service';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    authVersion?: string;
    adminExpiresAt?: number;
    driverExpiresAt?: number;
    csrfToken?: string;
    kioskActiveAt?: number;
    guestBookingIds?: string[];
  }
}

export type AuthenticatedRequest = Request & { principal: AccountProfile };

export const Roles = (...roles: UserRole[]) => SetMetadata('roles', roles);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = await this.auth.principal(request);
    if (!user) throw new UnauthorizedException();
    request.principal = user;
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<UserRole[]>('roles', [context.getHandler(), context.getClass()]);
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().principal;
    return !!user && (!roles?.length || roles.includes(user.role));
  }
}
