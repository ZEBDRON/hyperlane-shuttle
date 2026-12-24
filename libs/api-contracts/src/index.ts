export { DRIVER_HISTORY_DAYS, driverServiceDate, addDriverServiceDays } from './driver-calendar';

export type Id = string;
/** Integer CAD cents, never floating point dollars. */
export type MoneyCents = number;
/** YYYY-MM-DD in America/Vancouver; never implicitly parse with new Date(). */
export type ServiceDate = string;
export enum BookingStatus { PendingPayment = 'pending_payment', PendingConfirmation = 'pending_confirmation', Confirmed = 'confirmed', Rejected = 'rejected', Cancelled = 'cancelled', Completed = 'completed', NoShow = 'no_show' }
export enum PaymentStatus { Unpaid = 'unpaid', Pending = 'pending', Manual = 'manual', Paid = 'paid' }
export enum TripStatus { Draft = 'draft', Open = 'open', Departed = 'departed', Completed = 'completed', Cancelled = 'cancelled' }
export interface Page<T> { items: T[]; page: number; pageSize: number; total: number }
export interface ApiError { statusCode: number; message: string | string[]; requestId: string }

export type UserRole = 'super_admin' | 'airport_admin' | 'dispatcher' | 'read_only' | 'driver' | 'customer' | 'hotel' | 'corporate';
export interface AccountProfile {
  id: Id;
  role: UserRole;
  accountType: 'individual' | 'hotel' | 'corporate' | 'admin';
  fullName: string;
  companyName: string | null;
  email: string;
  phone: string | null;
  altPhone: string | null;
  address: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
}
export interface AuthSession { profile: AccountProfile; csrfToken: string }

export interface DriverTrip {
  id: Id;
  fromName: string;
  toName: string;
  tripDate: ServiceDate;
  departureTime: string | null;
  estimatedDepartureAt: string | null;
  status: TripStatus;
  vehicleUnit: string | null;
  vehiclePlate: string | null;
  vehicleCapacity: number | null;
  confirmedPassengers: number;
}
export interface DriverManifest {
  trip: DriverTrip;
  bookings: { bookingNumber: string; passengerTotal: number }[];
}

/** Precise navigation reference. A city reference is context, never a fallback passenger stop. */
export interface DriverMapLocation {
  name: string;
  key: string;
  isAirport?: boolean;
  address: string | null;
  meetingInstructions: string | null;
  placeId: string | null;
  latitude: number | null;
  longitude: number | null;
}
export type DriverPassengerAction = 'pickup' | 'dropoff';
export type DriverPassengerProgress = DriverPassengerAction | 'no_show';
export interface DriverPassenger {
  id: Id;
  name: string;
  phone?: string | null;
  canCall: boolean;
  callAttempted: boolean;
  status: 'pending' | 'checked_in' | 'no_show' | 'cancelled';
  droppedOff: boolean;
}
export interface DriverNavigation {
  trip: DriverTrip;
  bookings: {
    bookingId: Id;
    bookingNumber: string;
    passengerTotal: number;
    revision: number;
    passengers: DriverPassenger[];
    pickup: DriverMapLocation | null;
    dropoff: DriverMapLocation | null;
  }[];
}
