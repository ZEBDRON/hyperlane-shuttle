import { Module } from '@nestjs/common';
import { RolesGuard, SessionGuard } from '../../shared/http/security';
import { AdminAccountsController, AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { BookingAccess, BookingAccessController } from './booking-access.controller';
import { OtpDelivery } from './otp-delivery';

@Module({
  controllers: [AuthController, AdminAccountsController, BookingAccessController],
  providers: [AuthService, OtpDelivery, SessionGuard, RolesGuard, BookingAccess],
  exports: [AuthService, SessionGuard, RolesGuard, BookingAccess],
})
export class AuthModule {}
