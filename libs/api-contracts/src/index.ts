export type Id = string;
/** Integer CAD cents, never floating point dollars. */
export type MoneyCents = number;
/** YYYY-MM-DD in America/Vancouver; never implicitly parse with new Date(). */
export type ServiceDate = string;
export enum BookingStatus { PendingPayment = 'pending_payment', PendingConfirmation = 'pending_confirmation', Confirmed = 'confirmed', Rejected = 'rejected', Cancelled = 'cancelled', Completed = 'completed', NoShow = 'no_show' }
export enum PaymentStatus { Unpaid = 'unpaid', Pending = 'pending', Manual = 'manual', Paid = 'paid' }
export enum TripStatus { Open = 'open', Scheduled = 'scheduled', Cancelled = 'cancelled', Completed = 'completed' }
export interface Page<T> { items: T[]; page: number; pageSize: number; total: number }
export interface ApiError { statusCode: number; message: string | string[]; requestId: string }
