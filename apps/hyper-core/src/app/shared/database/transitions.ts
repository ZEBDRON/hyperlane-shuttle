import { ConflictException } from '@nestjs/common';
import { BookingStatus, PaymentStatus, TripStatus } from '@hyperlane-shuttle/api-contracts';
const bookings: Record<BookingStatus, readonly BookingStatus[]> = {
  pending_payment: [BookingStatus.PendingConfirmation, BookingStatus.Confirmed, BookingStatus.Cancelled],
  pending_confirmation: [BookingStatus.Confirmed, BookingStatus.Rejected, BookingStatus.Cancelled],
  confirmed: [BookingStatus.Cancelled, BookingStatus.Completed, BookingStatus.NoShow],
  rejected: [], cancelled: [], completed: [], no_show: [],
};
const payments: Record<PaymentStatus, readonly PaymentStatus[]> = {
  unpaid: [PaymentStatus.Pending, PaymentStatus.Manual, PaymentStatus.Paid],
  pending: [PaymentStatus.Unpaid, PaymentStatus.Paid, PaymentStatus.Manual],
  manual: [PaymentStatus.Paid], paid: [],
};
const trips: Record<TripStatus, readonly TripStatus[]> = {
  draft: [TripStatus.Open, TripStatus.Cancelled],
  open: [TripStatus.Draft, TripStatus.Departed, TripStatus.Cancelled],
  departed: [TripStatus.Completed], cancelled: [], completed: [],
};
export function assertTransition(domain: 'booking' | 'payment' | 'trip', from: string, to: string) {
  const graph = { booking: bookings, payment: payments, trip: trips }[domain] as Record<string, readonly string[]>;
  if (from !== to && !graph[from]?.includes(to)) throw new ConflictException(`Invalid ${domain} transition`);
}
// Reactivation/refunds require dedicated authorized workflows; no generic reverse transitions.
