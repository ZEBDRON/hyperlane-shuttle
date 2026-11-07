import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
export const Roles = (...roles: string[]) => SetMetadata('roles', roles);
// Authentication is default-deny until Phase 4 provides a persisted principal loader.
@Injectable()
export class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext) { return Boolean((context.switchToHttp().getRequest<Request>().session as unknown as { userId?: string })?.userId); }
}
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<string[]>('roles', [context.getHandler(), context.getClass()]);
    const principal = context.switchToHttp().getRequest().principal;
    return !roles?.length || roles.some(role => principal?.roles?.includes(role));
  }
}
