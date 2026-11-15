import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { HYPER_CORE_API_BASE } from '@hyperlane-shuttle/shuttle-auth';
import type { Page } from '@hyperlane-shuttle/api-contracts';
import { AdminAuthClient } from './admin-auth';
export type CatalogResource = 'airports' | 'cities' | 'stops' | 'vehicles' | 'trips';
export type Query = Record<string, string | number | undefined>;
export interface Booking {
    id: string;
    bookingNumber: string;
    status: string;
    paymentStatus: string;
    serviceMode: string;
    passengerTotal: number;
    tripDate: string | null;
    departureTime: string | null;
    from_type: 'airport' | 'city';
    from_location_id: string;
    to_type: 'airport' | 'city';
    to_location_id: string;
    cityId: string | null;
    direction: string | null;
    tripId: string | null;
    bookerName?: string;
    bookerEmail?: string;
    bookerPhone?: string;
    revision?: number;
    pickupName?: string;
    dropoffName?: string;
    notes?: string;
    passengers?: {
        id: string;
        fullName: string;
        checkInStatus: string;
    }[];
}
export interface Trip {
    id: string;
    from_type: 'airport' | 'city';
    from_location_id: string;
    to_type: 'airport' | 'city';
    to_location_id: string;
    city_id: string;
    direction: string;
    trip_date: string;
    departure_time: string | null;
    seat_capacity: number;
    driver_id: string | null;
    vehicle_id: string | null;
    status: string;
    active: boolean;
    fare_cents: number;
    booking_cutoff_minutes: number;
    driver_name?: string;
}
export interface Vehicle {
    id: string;
    unit_number: string;
    plate_number: string;
    make_model: string;
    passenger_capacity: number;
    active: boolean;
    colour: string;
    description?: string;
}
export interface Location {
    type?: 'airport' | 'city';
    id: string;
    name: string;
    active: boolean;
    location_id?: string | null;
    city_id?: string | null;
    point_type?: string;
    address?: string;
    is_default?: boolean;
}
export interface Driver {
    id: string;
    fullName: string;
    phone: string | null;
    active: boolean;
}
export type CatalogItem = Trip | Vehicle | Location;
export interface Dashboard {
    serviceDate: string;
    timeZone: string;
    bookingScope: {
        date: string | null;
        serviceMode: string | null;
    };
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
    statuses: {
        status: string;
        count: number;
    }[];
    todayTrips: Trip[];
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
    booking(id: string) { return this.get<Booking>('/bookings/' + encodeURIComponent(id)); }
    updateBookingStatus(id: string, revision: number, status: string, reason: string) {
        return this.auth.write<{
            id: string;
            revision: number;
        }>('/admin/bookings/' + encodeURIComponent(id) + '/status', { revision, status, reason }, 'PATCH');
    }
    catalog<T extends CatalogItem>(resource: CatalogResource | 'locations', query: Query = {}) {
        return this.all<T>('/catalog/' + resource, query).then(rows => resource !== 'trips' ? rows : rows.map(row => {
            const trip = row as Trip;
            return { ...trip, driver_id: trip.driver_id === '0' ? null : trip.driver_id, vehicle_id: trip.vehicle_id === '0' ? null : trip.vehicle_id } as T;
        }));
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
