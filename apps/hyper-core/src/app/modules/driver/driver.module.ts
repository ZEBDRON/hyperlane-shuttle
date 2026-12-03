import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DriverTripsController } from './driver-trips.controller';

@Module({
  imports: [AuthModule],
  controllers: [DriverTripsController],
})
export class DriverModule {}
