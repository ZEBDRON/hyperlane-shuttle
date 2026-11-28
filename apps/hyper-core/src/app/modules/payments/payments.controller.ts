import {
  Body, Controller, Headers, HttpCode, Param, Post, RawBodyRequest, Req, UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { PaymentsService } from './payments.service';
import { Stripe } from './stripe';
import { CancelBookingInput } from '../bookings/booking.dto';

@Controller('payments/stripe')
export class StripeWebhookController {
  constructor(private readonly stripe: Stripe, private readonly payments: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature: string) {
    await this.payments.webhook(this.stripe.verify(req.rawBody, signature));
    return { received: true };
  }
}

@Controller('bookings/:id')
@UseGuards(SessionGuard)
export class CheckoutController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('cancel')
  @HttpCode(200)
  cancel(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() input: CancelBookingInput) {
    return this.payments.cancelBooking(req.principal, id, input);
  }

  @Post('checkout')
  @HttpCode(200)
  start(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.payments.publicCheckout(req.principal, id, true);
  }

  @Post('checkout/reconcile')
  @HttpCode(200)
  reconcile(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.payments.publicCheckout(req.principal, id, false);
  }

  @Post('payments/:paymentId/record-manual')
  @HttpCode(200)
  @UseGuards(RolesGuard)
  @Roles('super_admin','airport_admin','dispatcher')
  manual(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Param('paymentId') paymentId: string) {
    return this.payments.manual(req.principal.id, id, paymentId);
  }
}
