import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BookingPricing } from './booking-pricing';
import { BookingWriteController, PassengerWriteController, SavedPassengersController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuthModule],
  controllers: [BookingWriteController, PassengerWriteController, SavedPassengersController],
  providers: [BookingPricing, BookingsService],
  exports: [BookingPricing, BookingsService],
})
export class BookingsModule {}
