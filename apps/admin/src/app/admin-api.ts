import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { HYPER_CORE_API_BASE } from '@hyperlane-shuttle/shuttle-auth';
import type { Page } from '@hyperlane-shuttle/api-contracts';
import { AdminAuthClient } from './admin-auth';
export type CatalogResource = 'locations' | 'airports' | 'cities' | 'stops' | 'vehicles' | 'trips';
export type Query = Record<string, string | number | undefined>;
export type AdministratorRole = 'super_admin' | 'airport_admin' | 'dispatcher' | 'read_only';
export interface Administrator {
    id: string;
    fullName: string;
    email: string;
    role: AdministratorRole;
    active: boolean;
}
// Fields exposed by the admin APIs over Hyper Core's schema.sql.
// IDs are serialized as strings, flags as booleans, and catalog fares as cents.
export type LocationType = 'airport' | 'city';
export type TripStatus = 'draft' | 'open' | 'departed' | 'completed' | 'cancelled';
export type BookingStatus = 'pending_payment' | 'pending_confirmation' | 'confirmed' | 'rejected' | 'cancelled' | 'completed' | 'no_show';
export type PaymentStatus = 'unpaid' | 'pending' | 'paid' | 'refunded' | 'manual';
export interface Journey {
    from_location_id: string;
    to_location_id: string;
}
export interface Booking extends Journey {
    id: string;
    bookingNumber: string;
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    passengerTotal: number;
    tripDate: string;
    departureTime: string | null;
    tripId: string;
    bookerName: string;
    bookerEmail: string;
    bookerPhone: string;
    revision: number;
    // Detail-only aliases for customer_notes and joined pickup/drop-off records.
    pickupName?: string | null;
    dropoffName?: string | null;
    notes?: string | null;
    passengers?: {
        id: string;
        fullName: string;
        phone?: string | null;
        email?: string | null;
        checkInStatus: 'pending' | 'checked_in' | 'no_show' | 'cancelled';
    }[];
}
export interface Trip extends Journey {
    id: string;
    trip_date: string;
    departure_time: string | null;
    remaining_seats: number | null;
    // Total booking records across all statuses, calculated by the admin catalog.
    booking_count: number;
    driver_id: string | null;
    vehicle_id: string | null;
    status: TripStatus;
    estimated_departure_at: string | null;
    fare_cents: number;
}
// The dashboard returns a bounded trip summary, not an editable catalog record.
export type DashboardTrip = Pick<Trip, 'id' | 'from_location_id' | 'to_location_id' | 'trip_date' | 'departure_time' | 'driver_id' | 'vehicle_id' | 'status' | 'estimated_departure_at'>;
export interface Vehicle {
    id: string;
    unit_number: string;
    plate_number: string | null;
    make_model: string | null;
    passenger_capacity: number;
    active: boolean;
    colour: string | null;
    description: string | null;
}
export interface MapReference {
    google_place_id?: string | null;
    latitude?: number | null;
    longitude?: number | null;
}
export interface Location extends MapReference {
    id: string;
    type: LocationType;
    name: string;
    active: boolean;
}
export interface PickupPoint extends MapReference {
    id: string;
    location_id: string;
    point_type: LocationType;
    name: string;
    street_address?: string | null;
    meeting_instructions?: string | null;
    is_default: boolean;
    active: boolean;
}
export type LocationItem = Location | PickupPoint;
export interface Driver {
    id: string;
    fullName: string;
    phone: string | null;
    active: boolean;
}
export type CatalogItem = Trip | Vehicle | Location | PickupPoint;
export interface Dashboard {
    serviceDate: string;
    timeZone: string;
    bookingScope: { date: string | null };
    summary: {
        pendingConfirmation: number;
        confirmed: number;
        trips: number;
        passengers: number;
    };
    attention: {
        pendingConfirmation: number;
        missingDrivers: number;
        missingVehicles: number;
    };
    statuses: { status: BookingStatus; count: number }[];
    todayTrips: DashboardTrip[];
    upcomingBookings: Booking[];
}
@Injectable({ providedIn: 'root' })
export class AdminApi {
    private readonly http = inject(HttpClient);
    private readonly base = inject(HYPER_CORE_API_BASE);
    private readonly auth = inject(AdminAuthClient);
    private get<T>(path: string, query: Query = {}) {
        let params = new HttpParams();
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== '')
                params = params.set(key, String(value));
        }
        return firstValueFrom(this.http.get<T>(this.base + '/admin' + path, { withCredentials: true, params }));
    }
    dashboard(scope: Query = {}) { return this.get<Dashboard>('/dashboard', scope); }
    bookings(query: Query = {}) { return this.get<Page<Booking>>('/bookings', query); }
    trips(query: Query = {}) {
        return this.get<Page<Trip>>('/catalog/trips', query).then(result => ({ ...result, items: result.items.map(trip => ({
            ...trip, driver_id: trip.driver_id === '0' ? null : trip.driver_id, vehicle_id: trip.vehicle_id === '0' ? null : trip.vehicle_id,
        })) }));
    }
    booking(id: string) { return this.get<Booking>('/bookings/' + encodeURIComponent(id)); }
    updateBookingStatus(id: string, revision: number, status: string, reason?: string) {
        return this.auth.write<{
            id: string;
            revision: number;
        }>('/admin/bookings/' + encodeURIComponent(id) + '/status', { revision, status, ...(reason?.trim() ? { reason: reason.trim() } : {}) }, 'PATCH');
    }
    catalog<T extends CatalogItem>(resource: CatalogResource, query: Query = {}) {
        return this.all<T>('/catalog/' + resource, query).then(rows => resource !== 'trips' ? rows : rows.map(row => {
            const trip = row as Trip;
            return { ...trip, driver_id: trip.driver_id === '0' ? null : trip.driver_id, vehicle_id: trip.vehicle_id === '0' ? null : trip.vehicle_id } as T;
        }));
    }
    createDriver(input: { fullName: string; email: string; phone: string }) {
        return this.auth.write<Driver>('/admin/drivers', input, 'POST');
    }
    drivers() { return this.all<Driver>('/drivers'); }
    exportBookings(query: Query = {}) { return this.all<Booking>('/bookings', query); }
    saveCatalog(resource: CatalogResource, body: Record<string, unknown>, id?: string) {
        return this.auth.write<CatalogItem>('/admin/catalog/' + resource + (id ? '/' + encodeURIComponent(id) : ''), body, id ? 'PUT' : 'POST');
    }
    setAccountActive(id: string, active: boolean) {
        return this.auth.write<{
            id: string;
            active: boolean;
        }>('/admin/accounts/' + encodeURIComponent(id) + '/active', { active }, 'PUT');
    }
    administrators(query: Query = {}) { return this.get<Page<Administrator>>('/accounts', query); }
    createAdministrator(input: { fullName: string; email: string; role: AdministratorRole }) {
        return this.auth.write<Administrator>('/admin/accounts', input, 'POST');
    }
    updateAdministrator(id: string, input: { role: AdministratorRole; active: boolean }) {
        return this.auth.write<{ id: string; role: AdministratorRole; active: boolean }>('/admin/accounts/' + encodeURIComponent(id), input, 'PUT');
    }
    updateTripStatus(id: string, status: TripStatus) {
        return this.auth.write<{ id: string; status: TripStatus }>('/admin/catalog/trips/' + encodeURIComponent(id) + '/status', { status }, 'PATCH');
    }
    importTrips(trips: Record<string, unknown>[]) {
        return this.auth.write<{ imported: number; ids: string[] }>('/admin/catalog/trips/import', { trips }, 'POST');
    }
    private async all<T>(path: string, query: Query = {}): Promise<T[]> {
        const rows: T[] = [];
        for (let page = 1; page <= 1000; page++) {
            const result = await this.get<Page<T>>(path, { ...query, page, pageSize: 100 });
            rows.push(...result.items);
            if (rows.length >= result.total)
                return rows;
            if (!result.items.length)
                throw new Error('The results changed while loading. Refresh and try again.');
        }
        throw new Error('Too many results. Narrow your filters and try again.');
    }
}
