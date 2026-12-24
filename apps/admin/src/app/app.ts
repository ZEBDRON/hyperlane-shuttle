import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { createSuccessNotice } from './success-notice';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminAuthClient } from './admin-auth';
import type { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { AdminApi, Booking, CatalogItem, CatalogResource, Dashboard, Driver, Journey, Location, LocationItem, PickupPoint, Query, Trip, Vehicle } from './admin-api';
import { CatalogEditor } from './catalog-editor';
import { TripImport } from './trip-import';
import { DriverEditor } from './driver-editor';
import { AdminAccounts } from './admin-accounts';
type BookingSort = 'booking' | 'journey' | 'departure' | 'passengers' | 'status' | 'action';
type TripSort = 'route' | 'departure' | 'driver' | 'vehicle' | 'bookings' | 'status';
type View = 'Dashboard' | 'Bookings' | 'Trips' | 'Fleet' | 'Locations' | 'Drivers' | 'Accounts';
@Component({
    imports: [FormsModule, DatePipe, CatalogEditor, TripImport, AdminAccounts, DriverEditor], selector: 'app-root', templateUrl: './app.html', styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
    private auth = inject(AdminAuthClient);
    private api = inject(AdminApi);
    @ViewChild('detailDialog')
    detailDialog?: ElementRef<HTMLDialogElement>;
    @ViewChild(AdminAccounts) accountDirectory?: AdminAccounts;
    readonly profile = signal<AccountProfile | null>(null);
    readonly checking = signal(true);
    readonly googleEnabled = signal(false);
    readonly busy = signal(false);
    readonly bookingStatusSaving = signal<string | null>(null);
    readonly tripStatusSaving = signal<string | null>(null);
    readonly loading = signal(false);
    readonly error = signal('');
    readonly notice = createSuccessNotice();
    readonly demo = signal(false);
    readonly bookings = signal<Booking[]>([]);
    readonly trips = signal<Trip[]>([]);
    readonly vehicles = signal<Vehicle[]>([]);
    readonly selected = signal<Booking | null>(null);
    readonly overview = signal<Dashboard | null>(null);
    readonly drivers = signal<Driver[]>([]);
    readonly airports = signal<Location[]>([]);
    readonly cities = signal<Location[]>([]);
    readonly stops = signal<PickupPoint[]>([]);
    readonly resultTotal = signal(0);
    readonly tripResultTotal = signal(0);
    readonly editorOpen = signal(false);
    readonly driverEditorOpen = signal(false);
    readonly tripImportOpen = signal(false);
    readonly editItem = signal<CatalogItem | null>(null);
    readonly pickupLocation = signal<Location | null>(null);
    readonly exporting = signal(false);
    readonly editorResource = signal<CatalogResource | null>(null);
    locationResource: 'locations' | 'airports' | 'cities' | 'stops' = 'locations';
    private requestVersion = 0;
    private sessionVersion = 0;
    private filterTimer?: ReturnType<typeof setTimeout>;
    view: View = 'Dashboard';
    search = '';
    status = '';
    cityFilter = '';
    tripFilter = '';
    date = '';
    page = 1;
    pageSize = 15;
    bookingSort: BookingSort = 'departure';
    bookingSortOrder: 'asc' | 'desc' = 'asc';
    readonly bookingColumns: { key: BookingSort; label: string }[] = [
        { key: 'booking', label: 'BOOKING' }, { key: 'journey', label: 'JOURNEY' },
        { key: 'departure', label: 'DEPARTURE' }, { key: 'passengers', label: 'PASSENGERS' },
        { key: 'status', label: 'STATUS' }, { key: 'action', label: 'ACTION' },
    ];
    private get sortsBookingsLocally() {
        return this.view === 'Bookings' && (this.bookingSort !== 'departure' || this.bookingSortOrder !== 'asc');
    }
    sortBookings(column: BookingSort) {
        const sortedLocally = this.sortsBookingsLocally;
        this.bookingSortOrder = this.bookingSort === column && this.bookingSortOrder === 'asc' ? 'desc' : 'asc';
        this.bookingSort = column;
        if (!this.demo() && sortedLocally !== this.sortsBookingsLocally) {
            this.bookings.set([]);
            this.resultTotal.set(0);
        }
        this.filtersChanged();
    }
    bookingAction(booking: Booking) {
        return booking.status === 'pending_confirmation' ? 'Review' : 'View';
    }
    private compareBookings(a: Booking, b: Booking) {
        if (this.bookingSort === 'departure' && Boolean(a.tripDate) !== Boolean(b.tripDate))
            return a.tripDate ? -1 : 1;
        const value = (booking: Booking): string | number => {
            switch (this.bookingSort) {
                case 'booking': return booking.bookingNumber;
                case 'journey': return this.tripName(booking);
                case 'departure': return `${this.day(booking.tripDate)} ${booking.departureTime || ''}`;
                case 'passengers': return booking.passengerTotal;
                case 'status': return this.label(booking.status);
                case 'action': return this.bookingAction(booking);
            }
        };
        const left = value(a), right = value(b);
        const comparison = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right));
        return (comparison || Number(a.id) - Number(b.id)) * (this.bookingSortOrder === 'asc' ? 1 : -1);
    }
    tripSort: TripSort = 'departure';
    tripSortOrder: 'asc' | 'desc' = 'asc';
    readonly tripColumns: { key: TripSort; label: string }[] = [
        { key: 'route', label: 'TRIP & ROUTE' }, { key: 'departure', label: 'DEPARTURE' },
        { key: 'driver', label: 'DRIVER' }, { key: 'vehicle', label: 'VEHICLE' },
        { key: 'bookings', label: 'BOOKINGS' }, { key: 'status', label: 'STATUS' },
    ];
    sortTrips(column: TripSort) {
        this.tripSortOrder = this.tripSort === column && this.tripSortOrder === 'asc' ? 'desc' : 'asc';
        this.tripSort = column;
        this.filtersChanged();
    }
    private compareTrips(a: Trip, b: Trip) {
        const value = (trip: Trip): string | number => {
            switch (this.tripSort) {
                case 'route': return this.tripName(trip);
                case 'departure': return `${trip.trip_date} ${trip.departure_time || ''}`;
                case 'driver': return this.driverName(trip.driver_id);
                case 'vehicle': return this.vehicleName(trip.vehicle_id);
                case 'bookings': return this.tripBookingCount(trip);
                case 'status': return trip.status;
            }
        };
        const left = value(a), right = value(b);
        const comparison = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right));
        return (comparison || Number(a.id) - Number(b.id)) * (this.tripSortOrder === 'asc' ? 1 : -1);
    }
    mobileMenu = false;
    assignmentFilter = '';
    loadFailed = false;
    nextStatus = '';
    reason = '';
    readonly today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    readonly nav: {
        label: View;
        icon: string;
    }[] = [
        { label: 'Dashboard', icon: 'pi-th-large' }, { label: 'Trips', icon: 'pi-directions' },
        { label: 'Bookings', icon: 'pi-ticket' }, { label: 'Fleet', icon: 'pi-car' },
        { label: 'Locations', icon: 'pi-map-marker' }, { label: 'Drivers', icon: 'pi-id-card' }, { label: 'Accounts', icon: 'pi-shield' },
    ];
    readonly bookingStatuses = ['pending_confirmation', 'confirmed', 'completed', 'pending_payment', 'cancelled', 'rejected', 'no_show'];
    async ngOnInit() {
        const callback = window.location.pathname === '/auth/callback';
        const params = new URLSearchParams(window.location.search);
        if (callback) window.history.replaceState({}, '', '/');
        try {
            if (callback) {
                if (params.has('error')) {
                    this.error.set('Google sign-in was cancelled or declined. Please try again.');
                } else if (params.get('code') && params.get('state')) {
                    await this.accept(await this.auth.finishGoogle(params.get('code')!, params.get('state')!));
                } else {
                    this.error.set('Google sign-in is incomplete. Please try again.');
                }
            } else {
                await this.accept(await this.auth.me());
            }
        }
        catch (e) {
            if (callback) this.error.set(e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500 && typeof e.error?.message === 'string'
                ? e.error.message : 'Google sign-in could not be completed. Please try again.');
            else if (e instanceof HttpErrorResponse && e.status === 403)
                this.error.set('This account does not have admin access. Sign in with an administrator account.');
            else if (!(e instanceof HttpErrorResponse && e.status === 401))
                this.error.set('Unable to connect. Check that the HyperCore API is running, then try signing in.');
        }
        finally {
            this.checking.set(false);
        }
        if (!this.profile()) {
            try { this.googleEnabled.set((await this.auth.googleOptions()).enabled); }
            catch { this.googleEnabled.set(false); }
        }
    }

    async signInWithGoogle() {
        if (this.busy()) return;
        this.busy.set(true);
        this.error.set('');
        try {
            const { url } = await this.auth.startGoogle();
            const target = new URL(url);
            if (target.origin !== 'https://accounts.google.com' || target.pathname !== '/o/oauth2/v2/auth') throw new Error('Invalid sign-in destination');
            window.location.assign(target.toString());
        } catch {
            this.error.set('Unable to start Google sign-in. Please try again.');
            this.busy.set(false);
        }
    }
    get canWrite() { return !this.demo() && ['super_admin', 'airport_admin', 'dispatcher'].includes(this.profile()?.role || ''); }
    get isSuperAdmin() { return this.profile()?.role === 'super_admin'; }
    get visibleNav() { return this.nav.filter(item => item.label !== 'Accounts' || this.isSuperAdmin); }
    get catalogResource(): CatalogResource | null { return this.view === 'Trips' ? 'trips' : this.view === 'Fleet' ? 'vehicles' : this.view === 'Locations' ? (this.locationResource === 'stops' ? 'stops' : 'locations') : null; }
    get initials() { return (this.profile()?.fullName || 'Admin').split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase(); }
    get firstName() { return this.profile()?.fullName?.split(' ')[0] || 'Admin'; }
    label(value: string) {
        return (value || '—').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    }
    tripName(item: Journey) {
        const locations = [...this.airports(), ...this.cities()];
        const from = locations.find(value => value.id === item.from_location_id)?.name || 'Location #' + item.from_location_id;
        const to = locations.find(value => value.id === item.to_location_id)?.name || 'Location #' + item.to_location_id;
        return from + ' → ' + to;
    }
    driverName(id: string | null) { if (id === '0')
        return 'Unassigned'; return this.drivers().find(driver => driver.id === id)?.fullName || (id ? `Driver #${id}` : 'Unassigned'); }
    vehicleName(id: string | null) { if (id === '0')
        return 'Unassigned'; return this.vehicles().find(v => v.id === id)?.unit_number || (id ? `Vehicle #${id}` : 'Unassigned'); }
    time(value: string | null) {
        if (!value)
            return 'To be arranged';
        const [hour, min] = value.split(':');
        return `${Number(hour) % 12 || 12}:${min} ${Number(hour) >= 12 ? 'PM' : 'AM'}`;
    }
    day(value: string | null) { return (value || '').slice(0, 10); }
    private async accept(account: AccountProfile) {
        if (!['super_admin', 'airport_admin', 'dispatcher', 'read_only'].includes(account.role)) {
            await this.auth.logout();
            this.error.set('This account does not have admin access.');
            return;
        }
        this.profile.set(account);
        this.error.set('');
        await this.refresh();
    }
    private clearSession() {
        this.notice.clear();
        this.sessionVersion++;
        this.requestVersion++;
        clearTimeout(this.filterTimer);
        this.closeDetail();
        this.editorOpen.set(false);
        this.tripImportOpen.set(false);
        this.driverEditorOpen.set(false);
        this.profile.set(null);
        this.demo.set(false);
        this.bookings.set([]);
        this.trips.set([]);
        this.vehicles.set([]);
        this.drivers.set([]);
        this.airports.set([]);
        this.cities.set([]);
        this.stops.set([]);
        this.overview.set(null);
        this.resultTotal.set(0);
        this.tripResultTotal.set(0);
        this.view = 'Dashboard';
        this.loading.set(false);
        this.search = this.status = this.cityFilter = this.date = this.assignmentFilter = this.tripFilter = '';
        this.page = 1;
    }
    async signOut() {
        this.busy.set(true);
        try {
            if (!this.demo())
                await this.auth.logout();
            this.clearSession();
            this.error.set('');
        }
        catch (error) {
            if (error instanceof HttpErrorResponse && error.status === 401) {
                this.clearSession();
                this.error.set('');
            }
            else
                this.error.set('Could not sign out. Please try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
    private failure(error: unknown, fallback: string) {
        if (error instanceof HttpErrorResponse && error.status === 401) {
            this.clearSession();
            this.error.set('Your session expired. Please sign in again.');
            return;
        }
        const message = error instanceof HttpErrorResponse ? error.error?.message : null;
        this.error.set(Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : error instanceof Error && !(error instanceof HttpErrorResponse) ? error.message : fallback);
    }
    private bookingQuery(): Query {
        return { q: this.search.trim(), date: this.date, status: this.status, cityId: this.cityFilter, tripId: this.tripFilter };
    }
    async refresh() {
        if (this.demo() || this.loading() || !this.profile())
            return;
        const session = this.sessionVersion;
        const request = ++this.requestVersion;
        clearTimeout(this.filterTimer);
        this.loading.set(true);
        this.error.set('');
        this.loadFailed = false;
        try {
            const [vehicles, locations, stops, drivers] = await Promise.all([
                this.api.catalog<Vehicle>('vehicles'),
                this.api.catalog<Location>('locations'),
                this.api.catalog<PickupPoint>('stops'), this.api.drivers(),
            ]);
            if (session !== this.sessionVersion)
                return;
            this.vehicles.set(vehicles);
            this.airports.set(locations.filter(location => location.type === 'airport'));
            this.cities.set(locations.filter(location => location.type === 'city'));
            this.stops.set(stops);
            this.drivers.set(drivers);
            if (request === this.requestVersion)
                await this.loadView();
        }
        catch (error) {
            if (session === this.sessionVersion && request === this.requestVersion) {
                this.loadFailed = true;
                this.failure(error, 'Operational data could not be loaded. Please try refreshing.');
            }
        }
        finally {
            if (session === this.sessionVersion && request === this.requestVersion)
                this.loading.set(false);
        }
    }
    async loadView() {
        if (this.demo() || !this.profile())
            return;
        clearTimeout(this.filterTimer);
        const request = ++this.requestVersion;
        const session = this.sessionVersion;
        this.loading.set(true);
        this.error.set('');
        this.loadFailed = false;
        const current = () => request === this.requestVersion && session === this.sessionVersion;
        try {
            if (this.view === 'Dashboard') {
                const result = await this.api.dashboard({ date: this.date });
                if (current())
                    this.overview.set(result);
            }
            else if (this.view === 'Bookings') {
                const query = this.bookingQuery();
                if (this.sortsBookingsLocally) {
                    const bookings = await this.api.allBookings(query);
                    if (current()) {
                        this.bookings.set(bookings.sort((a, b) => this.compareBookings(a, b)));
                        this.resultTotal.set(bookings.length);
                        this.page = Math.min(this.page, this.pageCount);
                    }
                } else {
                    const result = await this.api.bookings({ ...query, page: this.page, pageSize: this.pageSize });
                    if (current()) {
                        this.bookings.set(result.items);
                        this.resultTotal.set(result.total);
                        if (this.page > this.pageCount) {
                            this.page = this.pageCount;
                            await this.loadView();
                        }
                    }
                }
            }
            else if (this.view === 'Trips') {
                const result = await this.api.trips({ trip_date: this.date, city_id: this.cityFilter,
                    sort: this.tripSort, order: this.tripSortOrder, status: this.status, assignment: this.assignmentFilter, q: this.search.trim(), page: this.page, pageSize: this.pageSize });
                if (current()) {
                    this.trips.set(result.items);
                    this.tripResultTotal.set(result.total);
                    if (this.page > this.pageCount) {
                        this.page = this.pageCount;
                        await this.loadView();
                    }
                }
            }
            else if (this.view === 'Accounts' && this.isSuperAdmin) {
                await this.accountDirectory?.load();
            }
        }
        catch (error) {
            if (current()) {
                this.loadFailed = true;
                if (this.sortsBookingsLocally) {
                    this.bookings.set([]);
                    this.resultTotal.set(0);
                    this.page = 1;
                }
                this.failure(error, 'Could not load this view. Please try again.');
            }
        }
        finally {
            if (current())
                this.loading.set(false);
        }
    }
    filtersChanged(debounce = false) {
        this.page = 1;
        clearTimeout(this.filterTimer);
        if (this.demo())
            return;
        this.requestVersion++;
        if (debounce)
            this.filterTimer = setTimeout(() => void this.loadView(), 300);
        else
            void this.loadView();
    }
    changePage(page: number) {
        this.page = Math.min(Math.max(1, page), this.pageCount);
        if (!this.demo() && !this.sortsBookingsLocally)
            void this.loadView();
    }
    navigate(view: View, status = '', load = true) {
        if (view === 'Accounts' && !this.isSuperAdmin)
            return;
        clearTimeout(this.filterTimer);
        this.requestVersion++;
        this.view = view;
        this.search = '';
        this.status = status;
        this.cityFilter = '';
        this.tripFilter = '';
        this.date = '';
        this.assignmentFilter = '';
        this.page = 1;
        this.mobileMenu = false;
        this.error.set('');
        this.notice.clear();
        if (load)
            void this.loadView();
    }
    openBookings(status = '', onDay = false) {
        const day = this.date || (onDay ? this.today : '');
        this.navigate('Bookings', status, false);
        this.date = day;
        void this.loadView();
    }
    openTrips(assignment = '', cityId = '') {
        const day = this.view === 'Dashboard' ? this.overview()?.serviceDate || this.date || this.today : this.date;
        this.navigate('Trips', '', false);
        this.date = day;
        this.assignmentFilter = assignment;
        this.cityFilter = cityId;
        void this.loadView();
    }
    openTripBookings(trip: Trip) {
        this.navigate('Bookings', '', false);
        this.tripFilter = trip.id;
        this.date = this.day(trip.trip_date);
        this.cityFilter = this.cityFor(trip);
        void this.loadView();
    }
    tripBookingCount(trip: Trip) {
        return this.demo() ? this.bookings().filter(booking => booking.tripId === trip.id).length : trip.booking_count;
    }
    tripStatusChoices(trip: Trip): Trip['status'][] {
        const next: Record<Trip['status'], Trip['status'][]> = {
            draft: ['open', 'cancelled'], open: ['draft', 'departed', 'cancelled'],
            departed: ['completed'], completed: [], cancelled: [],
        };
        return [trip.status, ...next[trip.status]].filter(status => status !== 'draft' || trip.status === 'draft' || !trip.booking_count);
    }
    async changeTripStatus(trip: Trip, event: Event) {
        const select = event.target as HTMLSelectElement;
        const status = select.value as Trip['status'];
        select.value = trip.status;
        if (!this.canWrite || this.loading() || this.busy() || this.tripStatusSaving() || status === trip.status || !this.tripStatusChoices(trip).includes(status)) return;
        const session = this.sessionVersion;
        this.tripStatusSaving.set(trip.id);
        this.error.set(''); this.notice.clear();
        try {
            await this.api.updateTripStatus(trip.id, status);
            if (session !== this.sessionVersion) return;
            await this.loadView();
            if (session === this.sessionVersion) this.notice.show(`Status updated for Trip #${trip.id}.`);
        } catch (error) {
            if (session === this.sessionVersion) this.failure(error, 'Trip status could not be saved. Please try again.');
        } finally { this.tripStatusSaving.set(null); }
    }
    resetFilters() {
        this.tripFilter = '';
        this.assignmentFilter = '';
        this.search = '';
        this.status = '';
        this.cityFilter = '';
        this.date = '';
        this.page = 1;
        void this.loadView();
    }
    get hasFilters() { return !!(this.search || this.status || this.cityFilter || this.date || this.assignmentFilter || this.tripFilter); }
    get scopedBookings() { return this.bookings().filter(b => (!this.date || this.day(b.tripDate) === this.date) && (!this.tripFilter || b.tripId === this.tripFilter)); }
    get pending() { if (!this.demo())
        return this.overview()?.summary.pendingConfirmation ?? 0; return this.scopedBookings.filter(b => b.status === 'pending_confirmation').length; }
    get confirmed() { if (!this.demo())
        return this.overview()?.summary.confirmed ?? 0; return this.scopedBookings.filter(b => b.status === 'confirmed').length; }
    get completed() { if (!this.demo())
        return this.overview()?.statuses.find(item => item.status === 'completed')?.count ?? 0; return this.scopedBookings.filter(b => b.status === 'completed').length; }
    get tripCount() { return this.demo() ? this.activeTrips.length : this.overview()?.summary.trips ?? 0; }
    get activeTrips() { if (!this.demo())
        return this.overview()?.todayTrips ?? []; return this.trips().filter(t => ['open', 'departed', 'completed'].includes(t.status) && this.day(t.trip_date) === (this.date || this.today)); }
    get missingDrivers() { if (!this.demo())
        return this.overview()?.attention.missingDrivers ?? 0; return this.activeTrips.filter(t => !t.driver_id).length; }
    get missingVehicles() { if (!this.demo())
        return this.overview()?.attention.missingVehicles ?? 0; return this.activeTrips.filter(t => !t.vehicle_id).length; }
    get passengerCount() { if (!this.demo())
        return this.overview()?.summary.passengers ?? 0; return this.scopedBookings.filter(b => this.day(b.tripDate) === (this.date || this.today) && ['confirmed', 'pending_confirmation', 'completed'].includes(b.status)).reduce((sum, b) => sum + Number(b.passengerTotal), 0); }
    get filteredTrips() {
        const source = this.trips();
        return source.filter(t => (!this.assignmentFilter || (['open', 'departed', 'completed'].includes(t.status) && (this.assignmentFilter === 'driver' ? !t.driver_id : !t.vehicle_id))) && (!this.date || this.day(t.trip_date) === this.date) && (!this.status || t.status === this.status) && (!this.cityFilter || (t.from_location_id === this.cityFilter || t.to_location_id === this.cityFilter)) && `${this.tripName(t)} ${t.id} ${this.vehicleName(t.vehicle_id)} ${this.driverName(t.driver_id)}`.toLowerCase().includes(this.search.toLowerCase())).sort((a, b) => this.compareTrips(a, b));
    }
    get visibleTrips() { return this.demo() ? this.filteredTrips.slice((this.page - 1) * this.pageSize, this.page * this.pageSize) : this.trips(); }
    get tripsTotal() { return this.demo() ? this.filteredTrips.length : this.tripResultTotal(); }
    get filteredBookings() {
        if (!this.demo())
            return this.view === 'Dashboard' ? this.overview()?.upcomingBookings ?? [] : this.bookings();
        return this.scopedBookings.filter(b => (this.view !== 'Dashboard' || (!['cancelled', 'rejected', 'no_show'].includes(b.status) && (!b.tripDate || this.day(b.tripDate) >= (this.date || this.today)))) && (!this.status || b.status === this.status) && (!this.cityFilter || (b.from_location_id === this.cityFilter || b.to_location_id === this.cityFilter)) && `${b.bookingNumber} ${b.bookerName || ''} ${b.bookerEmail || ''} ${this.tripName(b)}`.toLowerCase().includes(this.search.toLowerCase())).sort((a, b) => `${a.tripDate || '9999'}${a.departureTime}`.localeCompare(`${b.tripDate || '9999'}${b.departureTime}`));
    }
    get bookingTotal() { return this.demo() || this.view === 'Dashboard' ? this.filteredBookings.length : this.resultTotal(); }
    get totalScopedBookings() { return this.demo() ? this.scopedBookings.length : this.overview()?.statuses.reduce((total, item) => total + item.count, 0) ?? 0; }
    get bookingPage() {
        const bookings = this.filteredBookings;
        if (!this.demo() && !this.sortsBookingsLocally) return bookings;
        if (this.demo() && this.view === 'Bookings') bookings.sort((a, b) => this.compareBookings(a, b));
        return bookings.slice((this.page - 1) * this.pageSize, this.page * this.pageSize);
    }
    get tableTotal() { return this.view === 'Trips' ? this.tripsTotal : this.bookingTotal; }
    get pageCount() {
        const pages = Math.max(1, Math.ceil(this.tableTotal / this.pageSize));
        return this.sortsBookingsLocally ? pages : Math.min(1000, pages);
    }
    get rangeEnd() { return Math.min(this.page * this.pageSize, this.tableTotal); }
    get filteredVehicles() { return this.vehicles().filter(v => `${v.unit_number} ${v.make_model || ''} ${v.plate_number || ''}`.toLowerCase().includes(this.search.toLowerCase()) && (!this.status || String(v.active) === this.status)); }
    get distribution() {
        const total = this.totalScopedBookings;
        return [{ label: 'Confirmed', count: this.confirmed, color: '#063970' }, { label: 'Completed', count: this.completed, color: '#047857' }, { label: 'Pending confirmation', count: this.pending, color: '#92400e' }, { label: 'Other', count: total - this.confirmed - this.completed - this.pending, color: '#64748b' }];
    }
    get donut() {
        let start = 0;
        return 'conic-gradient(' + this.distribution.map(d => { const end = start + (this.totalScopedBookings ? d.count / this.totalScopedBookings * 100 : 0); const part = `${d.color} ${start}% ${end}%`; start = end; return part; }).join(',') + ')';
    }
    async openBooking(booking: Booking) {
        const session = this.sessionVersion;
        this.selected.set(null);
        this.reason = '';
        this.nextStatus = '';
        this.notice.clear();
        this.error.set('');
        this.busy.set(true);
        try {
            const detail = this.demo() ? booking : await this.api.booking(booking.id);
            if (session !== this.sessionVersion || !this.profile())
                return;
            this.selected.set(detail);
            this.detailDialog?.nativeElement.showModal();
        }
        catch (error) {
            if (session === this.sessionVersion)
                this.failure(error, 'Booking details could not be loaded. Please try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
    closeDetail() { this.detailDialog?.nativeElement.close(); this.selected.set(null); }
    bookingStatusChoices(booking: Booking): string[] {
        const next: Record<string, string[]> = {
            pending_payment: ['pending_confirmation', 'confirmed', 'cancelled'],
            pending_confirmation: ['confirmed', 'rejected', 'cancelled'],
            confirmed: ['cancelled', 'completed', 'no_show'],
            rejected: ['pending_confirmation'], cancelled: ['pending_confirmation'],
            completed: [], no_show: [],
        };
        return [booking.status, ...(next[booking.status] || [])];
    }
    private bookingStatusMessage(booking: Booking, status: string) {
        const name = booking.bookerName?.trim() || 'the passenger';
        return `Status update to ${this.label(status)} for ${name}`;
    }
    async changeBookingStatus(booking: Booking, event: Event) {
        const select = event.target as HTMLSelectElement;
        const status = select.value;
        select.value = booking.status;
        if (!this.canWrite || this.loading() || this.busy() || this.bookingStatusSaving() ||
            status === booking.status || !this.bookingStatusChoices(booking).includes(status)) return;
        const session = this.sessionVersion;
        this.bookingStatusSaving.set(booking.id);
        this.busy.set(true);
        this.error.set(''); this.notice.clear();
        try {
            if (booking.revision === undefined) throw new Error('Reload the booking before changing its status.');
            await this.api.updateBookingStatus(booking.id, booking.revision, status);
            if (session !== this.sessionVersion) return;
            await this.refresh();
            if (session === this.sessionVersion) this.notice.show(this.bookingStatusMessage(booking, status));
        } catch (error) {
            if (session === this.sessionVersion) this.failure(error, 'Booking status could not be saved. Please refresh and try again.');
        } finally {
            this.bookingStatusSaving.set(null);
            this.busy.set(false);
        }
    }
    async updateStatus() {
        const booking = this.selected();
        const status = this.nextStatus;
        if (!booking || !this.canWrite || this.busy() || !status)
            return;
        const session = this.sessionVersion;
        this.busy.set(true);
        this.error.set('');
        try {
            if (booking.revision === undefined)
                throw new Error('Reload the booking before changing its status.');
            await this.api.updateBookingStatus(booking.id, booking.revision, status, this.reason.trim() || undefined);
            if (session !== this.sessionVersion) return;
            this.closeDetail();
            await this.refresh();
            if (session === this.sessionVersion) this.notice.show(this.bookingStatusMessage(booking, status));
        }
        catch (e) {
            this.failure(e, 'Status could not be updated. Check the transition and try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
    async exportBookings() {
        if (this.exporting())
            return;
        const session = this.sessionVersion;
        this.exporting.set(true);
        this.error.set('');
        try {
            const bookings = this.demo() ? this.filteredBookings : await this.api.allBookings(this.view === 'Dashboard' ? { date: this.date } : this.bookingQuery());
            if (session !== this.sessionVersion || !this.profile())
                return;
            const cell = (value: unknown) => '"' + String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""') + '"';
            const rows = [['Booking', 'Passenger', 'Email', 'Journey', 'Date', 'Time', 'Passengers', 'Status'], ...bookings.map(b => [b.bookingNumber, b.bookerName, b.bookerEmail, this.tripName(b), this.day(b.tripDate), b.departureTime, b.passengerTotal, this.label(b.status)])];
            const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = `hyperlane-${this.demo() ? 'sample-' : ''}bookings.csv`;
            link.click();
            URL.revokeObjectURL(url);
        }
        catch (error) {
            this.failure(error, 'The export could not be downloaded. Try narrowing your filters.');
        }
        finally {
            this.exporting.set(false);
        }
    }
    get filteredDrivers() { return this.drivers().filter(driver => `${driver.fullName} ${driver.phone || ''} ${driver.id}`.toLowerCase().includes(this.search.toLowerCase()) && (!this.status || String(driver.active) === this.status)); }
    get filteredLocations() {
        const source = this.locationResource === 'locations' ? [...this.airports(), ...this.cities()] : this.locationResource === 'airports' ? this.airports() : this.locationResource === 'cities' ? this.cities() : this.stops();
        return source.filter(item => `${item.name} ${this.isPickupPoint(item) ? this.locationOwner(item) : item.type}`.toLowerCase().includes(this.search.trim().toLowerCase()) && (!this.status || String(item.active) === this.status));
    }
    isPickupPoint(item: LocationItem): item is PickupPoint { return 'location_id' in item; }
    locationType(item: LocationItem) { return this.isPickupPoint(item) ? item.point_type : item.type; }
    locationOwner(item: LocationItem) {
        return this.isPickupPoint(item) ? [...this.airports(), ...this.cities()].find(location => location.id === item.location_id)?.name || '—' : '—';
    }
    cityFor(item: Journey) { return this.cities().find(city => city.id === item.from_location_id || city.id === item.to_location_id)?.id || ''; }
    selectLocations(resource: 'locations' | 'airports' | 'cities' | 'stops') { this.locationResource = resource; this.search = ''; this.status = ''; }
    locationStopCount(id: string) { return this.stops().filter(stop => stop.location_id === id).length; }
    openEditor(item: CatalogItem | null = null, resource = this.catalogResource) {
        if (!this.canWrite || !resource) return;
        this.pickupLocation.set(null);
        this.editorResource.set(resource);
        this.editItem.set(item);
        this.editorOpen.set(true);
    }
    openTripImport() { if (this.canWrite && !this.loading()) this.tripImportOpen.set(true); }
    get importLocations() { return [...this.cities(), ...this.airports()]; }
    async tripsImported(count: number) {
        const session = this.sessionVersion;
        this.tripImportOpen.set(false);
        this.page = 1;
        await this.loadView();
        if (session === this.sessionVersion) this.notice.show(`${count} trips imported successfully.`);
    }
    openPickupPoint(location: LocationItem) {
        if (!this.canWrite || this.isPickupPoint(location)) return;
        this.openEditor(null, 'stops');
        this.pickupLocation.set(location);
    }
    async catalogSaved() {
        const session = this.sessionVersion;
        const resource = this.editorResource();
        this.editorOpen.set(false);
        if (this.view === 'Locations') this.selectLocations(resource === 'stops' ? 'stops' : 'locations');
        await this.refresh();
        if (session === this.sessionVersion) this.notice.show(resource === 'locations' ? 'Location saved successfully.' : resource === 'stops' ? 'Pickup point saved successfully.' : 'Catalog changes saved successfully.');
    }
    openDriverEditor() {
        if (this.isSuperAdmin && !this.demo() && !this.busy()) this.driverEditorOpen.set(true);
    }
    async driverCreated() {
        this.driverEditorOpen.set(false);
        if (!this.profile() || this.demo()) return;
        const session = this.sessionVersion;
        this.search = '';
        this.status = '';
        await this.refresh();
        if (session === this.sessionVersion) this.notice.show('Driver created. They can now sign in using a phone verification code.');
    }
    async manageDriver(driver: Driver) {
        if (!this.isSuperAdmin || this.demo() || this.busy()) return;
        const session = this.sessionVersion;
        const active = !driver.active;
        this.busy.set(true);
        this.error.set('');
        this.notice.clear();
        try {
            await this.api.setAccountActive(driver.id, active);
            if (session !== this.sessionVersion) return;
            await this.refresh();
            if (session === this.sessionVersion) this.notice.show(`${driver.fullName} ${active ? 'activated' : 'deactivated'} successfully.`);
        }
        catch (error) {
            if (session === this.sessionVersion) this.failure(error, 'Driver access could not be updated.');
        }
        finally {
            this.busy.set(false);
        }
    }
    ngOnDestroy() { this.notice.clear(); clearTimeout(this.filterTimer); this.requestVersion++; this.sessionVersion++; }
    preview() {
        this.error.set('');
        this.demo.set(true);
        this.profile.set({ id: 'preview', fullName: 'Alex Morgan', email: 'admin@hyperlanesolutions.com', role: 'super_admin', accountType: 'admin', companyName: null, phone: null, altPhone: null, address: null, emailVerified: true, phoneVerified: false });
        this.airports.set([{ id: '1', type: 'airport', name: 'Vancouver International Airport', active: true }]);
        this.cities.set([{ id: '2', type: 'city', name: 'Whistler', active: true }, { id: '3', type: 'city', name: 'Squamish', active: true }]);
        this.vehicles.set([
            { id: '1', unit_number: 'HL-001', plate_number: 'BC 4829', make_model: 'Mercedes-Benz Sprinter', passenger_capacity: 14, active: true, colour: 'Black', description: null },
            { id: '2', unit_number: 'HL-002', plate_number: 'BC 7261', make_model: 'Ford Transit', passenger_capacity: 12, active: true, colour: 'White', description: null },
            { id: '3', unit_number: 'HL-003', plate_number: 'BC 3918', make_model: 'Mercedes-Benz Sprinter', passenger_capacity: 14, active: false, colour: 'Silver', description: null },
        ]);
        this.trips.set(['07:30', '09:00', '10:30', '12:00', '14:30', '16:00', '17:30', '19:00'].map<Trip>((time, i) => {
            const city = i % 3 === 2 ? '3' : '2';
            const inbound = i % 3 === 1;
            return { id: String(i + 1), from_location_id: inbound ? city : '1', to_location_id: inbound ? '1' : city, trip_date: this.today, departure_time: time, booking_count: 0, remaining_seats: i === 3 || i === 5 ? null : 14, driver_id: i === 3 ? null : String(i + 10), vehicle_id: i === 3 || i === 5 ? null : String(i % 2 + 1), status: i < 2 ? 'completed' : 'open', estimated_departure_at: null, fare_cents: 7500 };
        }));
        const names = ['Olivia Bennett', 'James Wilson', 'Sophia Chen', 'Liam Anderson', 'Emma Thompson', 'Noah Patel', 'Amelia Garcia', 'Ethan Brooks'];
        this.bookings.set(Array.from({ length: 36 }, (_, i): Booking => ({ id: String(i + 1), bookingNumber: `HL-${String(2048 + i)}`, bookerName: names[i % 8], bookerEmail: names[i % 8].toLowerCase().replace(' ', '.') + '@example.com', bookerPhone: '+1 604 555 0100', passengerTotal: i % 4 + 1, from_location_id: this.trips()[i % 8].from_location_id, to_location_id: this.trips()[i % 8].to_location_id, tripId: String(i % 8 + 1), tripDate: this.today, departureTime: this.trips()[i % 8].departure_time, status: i < 7 ? 'pending_confirmation' : i < 25 ? 'confirmed' : i < 33 ? 'completed' : 'cancelled', paymentStatus: 'paid', revision: 0, pickupName: 'Vancouver International Airport', dropoffName: 'Whistler Village' })));
        this.drivers.set(this.trips().filter(trip => trip.driver_id).map(trip => ({ id: String(trip.driver_id), fullName: 'Sample driver ' + trip.driver_id, phone: '+1 604 555 0100', active: true })));
        this.airports.set([{ id: '1', type: 'airport', name: 'Vancouver International Airport', active: true }]);
        this.cities.set([{ id: '2', type: 'city', name: 'Whistler', active: true }, { id: '3', type: 'city', name: 'Squamish', active: true }]);
        this.stops.set([{ id: '1', name: 'YVR arrivals', point_type: 'airport', location_id: '1', is_default: true, active: true }]);
        this.navigate('Dashboard');
    }
    @HostListener('document:keydown.escape')
    escape() { this.mobileMenu = false; }
}
