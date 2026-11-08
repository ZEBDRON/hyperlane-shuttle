import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BookingsModule } from '../bookings/bookings.module';
import { KioskController } from './kiosk.controller';
import { CheckoutController, StripeWebhookController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { ReceiptsController } from './receipts.controller';
import { Stripe } from './stripe';

@Module({
  imports: [AuthModule, BookingsModule],
  controllers: [CheckoutController, StripeWebhookController, KioskController, ReceiptsController],
  providers: [PaymentsService, Stripe],
  exports: [PaymentsService],
})
export class PaymentsModule {}
