import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { HYPER_CORE_API_BASE } from '@hyperlane-shuttle/shuttle-auth';
import type { Page } from '@hyperlane-shuttle/api-contracts';
export interface Booking {
    id: string;
    bookingNumber: string;
    status: string;
    paymentStatus: string;
    serviceMode: string;
    passengerTotal: number;
    tripDate: string;
    departureTime: string;
    routeId: string;
    tripId: string;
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
    route_id: string;
    trip_date: string;
    departure_time: string;
    seat_capacity: number;
    driver_id: string | null;
    vehicle_id: string | null;
    status: string;
    active: boolean;
    fare_cents: number;
    booking_cutoff_minutes: number;
}
export interface Route {
    id: string;
    route_name: string;
    active: boolean;
    direction: string;
}
export interface Vehicle {
    id: string;
    unit_number: string;
    plate_number: string;
    make_model: string;
    passenger_capacity: number;
    active: boolean;
    colour: string;
}
@Injectable({ providedIn: 'root' })
export class AdminApi {
    private http = inject(HttpClient);
    private base = inject(HYPER_CORE_API_BASE);
    get<T>(path: string) { return firstValueFrom(this.http.get<T>(this.base + path, { withCredentials: true })); }
    async all<T>(path: string): Promise<T[]> {
        const rows: T[] = [];
        let page = 1;
        let result: Page<T>;
        do {
            result = await this.get<Page<T>>(`${path}?page=${page++}&pageSize=100`);
            rows.push(...result.items);
        } while (result.items.length > 0 && rows.length < result.total);
        return rows;
    }
}
