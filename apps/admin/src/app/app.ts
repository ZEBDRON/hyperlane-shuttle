import { Component, ElementRef, HostListener, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ShuttleAuthClient } from '@hyperlane-shuttle/shuttle-auth';
import type { AccountProfile } from '@hyperlane-shuttle/api-contracts';
import { AdminApi, Booking, Route, Trip, Vehicle } from './admin-api';
type View = 'Dashboard' | 'Bookings' | 'Trips' | 'Routes' | 'Fleet';
@Component({
    imports: [FormsModule, DatePipe], selector: 'app-root', templateUrl: './app.html', styleUrl: './app.scss',
})
export class App implements OnInit {
    private auth = inject(ShuttleAuthClient);
    private api = inject(AdminApi);
    @ViewChild('detailDialog')
    detailDialog?: ElementRef<HTMLDialogElement>;
    readonly profile = signal<AccountProfile | null>(null);
    readonly checking = signal(true);
    readonly busy = signal(false);
    readonly loading = signal(false);
    readonly error = signal('');
    readonly notice = signal('');
    readonly demo = signal(false);
    readonly bookings = signal<Booking[]>([]);
    readonly trips = signal<Trip[]>([]);
    readonly routes = signal<Route[]>([]);
    readonly vehicles = signal<Vehicle[]>([]);
    readonly selected = signal<Booking | null>(null);
    view: View = 'Dashboard';
    email = '';
    password = '';
    showPassword = false;
    search = '';
    status = '';
    service = '';
    routeFilter = '';
    date = '';
    page = 1;
    pageSize = 6;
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
        { label: 'Dashboard', icon: 'pi-th-large' }, { label: 'Bookings', icon: 'pi-ticket' },
        { label: 'Trips', icon: 'pi-directions' }, { label: 'Routes', icon: 'pi-map' }, { label: 'Fleet', icon: 'pi-car' },
    ];
    readonly bookingStatuses = ['pending_confirmation', 'confirmed', 'completed', 'pending_payment', 'cancelled', 'rejected', 'no_show'];
    async ngOnInit() {
        try {
            await this.accept(await this.auth.me());
        }
        catch (e) {
            if (!(e instanceof HttpErrorResponse && e.status === 401))
                this.error.set('Unable to connect. Check that the HyperCore API is running, then try signing in.');
        }
        finally {
            this.checking.set(false);
        }
    }
    get canWrite() { return !this.demo() && ['super_admin', 'airport_admin', 'dispatcher'].includes(this.profile()?.role || ''); }
    get initials() { return (this.profile()?.fullName || 'Admin').split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase(); }
    get firstName() { return this.profile()?.fullName?.split(' ')[0] || 'Admin'; }
    label(value: string) { if (value === 'shuttle')
        return 'Shared shuttle'; return (value || '—').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
    routeName(id: string) { return this.routes().find(r => r.id === id)?.route_name || (id ? `Route #${id}` : 'Private charter'); }
    vehicleName(id: string | null) { return this.vehicles().find(v => v.id === id)?.unit_number || (id ? `Vehicle #${id}` : 'Unassigned'); }
    time(value: string) {
        if (!value)
            return 'To be arranged';
        const [hour, min] = value.split(':');
        return `${Number(hour) % 12 || 12}:${min} ${Number(hour) >= 12 ? 'PM' : 'AM'}`;
    }
    day(value: string) { return (value || '').slice(0, 10); }
    async signIn() {
        if (this.busy())
            return;
        this.busy.set(true);
        this.error.set('');
        try {
            await this.accept(await this.auth.authenticate('login', { email: this.email.trim(), password: this.password }));
            this.password = '';
        }
        catch (e) {
            this.error.set(e instanceof HttpErrorResponse && e.status === 401 ? 'Email or password is incorrect. Please try again.' : 'Sign-in failed. Check your connection and try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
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
    async signOut() {
        this.busy.set(true);
        try {
            if (!this.demo())
                await this.auth.logout();
            this.closeDetail();
            this.profile.set(null);
            this.demo.set(false);
            this.bookings.set([]);
            this.trips.set([]);
            this.routes.set([]);
            this.vehicles.set([]);
            this.navigate('Dashboard');
            this.error.set('');
            this.notice.set('');
            this.email = '';
            this.password = '';
        }
        catch {
            this.error.set('Could not sign out. Please try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
    async refresh() {
        if (this.demo() || this.loading())
            return;
        this.loading.set(true);
        this.error.set('');
        this.loadFailed = false;
        try {
            const [bookings, trips, routes, vehicles] = await Promise.all([
                this.api.all<Booking>('/bookings'), this.api.all<Trip>('/admin/catalog/trips'),
                this.api.all<Route>('/admin/catalog/routes'), this.api.all<Vehicle>('/admin/catalog/vehicles'),
            ]);
            this.bookings.set(bookings);
            this.trips.set(trips);
            this.routes.set(routes);
            this.vehicles.set(vehicles);
        }
        catch (e) {
            this.loadFailed = true;
            if (e instanceof HttpErrorResponse && e.status === 401) {
                this.profile.set(null);
                this.error.set('Your session expired. Please sign in again.');
            }
            else
                this.error.set('Operational data could not be loaded. Please try refreshing.');
        }
        finally {
            this.loading.set(false);
        }
    }
    navigate(view: View, status = '') { this.view = view; this.search = ''; this.status = status; this.service = ''; this.routeFilter = ''; this.date = ''; this.assignmentFilter = ''; this.page = 1; this.mobileMenu = false; }
    openBookings(status = '', onDay = false) {
        const day = this.date || (onDay ? this.today : '');
        const service = this.service;
        this.navigate('Bookings', status);
        this.date = day;
        this.service = service;
    }
    openTrips(assignment = '') {
        const day = this.date || this.today;
        this.navigate('Trips');
        this.date = day;
        this.assignmentFilter = assignment;
    }
    resetFilters() { this.assignmentFilter = ''; this.search = ''; this.status = ''; this.service = ''; this.routeFilter = ''; this.date = ''; this.page = 1; }
    get hasFilters() { return !!(this.search || this.status || this.service || this.routeFilter || this.date || this.assignmentFilter); }
    get scopedBookings() { return this.bookings().filter(b => (!this.date || this.day(b.tripDate) === this.date) && (!this.service || b.serviceMode === this.service)); }
    get pending() { return this.scopedBookings.filter(b => b.status === 'pending_confirmation').length; }
    get confirmed() { return this.scopedBookings.filter(b => b.status === 'confirmed').length; }
    get completed() { return this.scopedBookings.filter(b => b.status === 'completed').length; }
    get activeTrips() { return this.trips().filter(t => t.active && t.status !== 'cancelled' && this.day(t.trip_date) === (this.date || this.today)); }
    get missingDrivers() { return this.activeTrips.filter(t => !t.driver_id).length; }
    get missingVehicles() { return this.activeTrips.filter(t => !t.vehicle_id).length; }
    get passengerCount() { return this.scopedBookings.filter(b => this.day(b.tripDate) === (this.date || this.today) && ['confirmed', 'pending_confirmation', 'completed'].includes(b.status)).reduce((sum, b) => sum + Number(b.passengerTotal), 0); }
    get visibleTrips() {
        const source = this.view === 'Dashboard' ? this.activeTrips : this.trips();
        return source.filter(t => (!this.assignmentFilter || (t.active && t.status !== 'cancelled' && (this.assignmentFilter === 'driver' ? !t.driver_id : !t.vehicle_id))) && (!this.date || this.day(t.trip_date) === this.date) && (!this.status || t.status === this.status) && (!this.routeFilter || t.route_id === this.routeFilter) && `${this.routeName(t.route_id)} ${t.id} ${this.vehicleName(t.vehicle_id)} ${t.driver_id || 'unassigned'}`.toLowerCase().includes(this.search.toLowerCase())).sort((a, b) => `${a.trip_date}${a.departure_time}`.localeCompare(`${b.trip_date}${b.departure_time}`));
    }
    get filteredBookings() {
        return this.scopedBookings.filter(b => (this.view !== 'Dashboard' || (!['cancelled', 'rejected', 'no_show'].includes(b.status) && (!b.tripDate || this.day(b.tripDate) >= (this.date || this.today)))) && (!this.status || b.status === this.status) && (!this.routeFilter || b.routeId === this.routeFilter) && `${b.bookingNumber} ${b.bookerName || ''} ${b.bookerEmail || ''} ${this.routeName(b.routeId)}`.toLowerCase().includes(this.search.toLowerCase())).sort((a, b) => `${a.tripDate || '9999'}${a.departureTime}`.localeCompare(`${b.tripDate || '9999'}${b.departureTime}`));
    }
    get bookingPage() { return this.filteredBookings.slice((this.page - 1) * this.pageSize, this.page * this.pageSize); }
    get pageCount() { return Math.max(1, Math.ceil(this.filteredBookings.length / this.pageSize)); }
    get rangeEnd() { return Math.min(this.page * this.pageSize, this.filteredBookings.length); }
    get filteredRoutes() { return this.routes().filter(r => `${r.route_name} ${r.direction}`.toLowerCase().includes(this.search.toLowerCase()) && (!this.status || String(r.active) === this.status)); }
    get filteredVehicles() { return this.vehicles().filter(v => `${v.unit_number} ${v.make_model} ${v.plate_number}`.toLowerCase().includes(this.search.toLowerCase()) && (!this.status || String(v.active) === this.status)); }
    get distribution() {
        const total = this.scopedBookings.length;
        return [{ label: 'Confirmed', count: this.confirmed, color: '#6554d8' }, { label: 'Completed', count: this.completed, color: '#42b6a0' }, { label: 'Pending confirmation', count: this.pending, color: '#e8ad50' }, { label: 'Other', count: total - this.confirmed - this.completed - this.pending, color: '#dce1ee' }];
    }
    get donut() {
        let start = 0;
        return 'conic-gradient(' + this.distribution.map(d => { const end = start + (this.scopedBookings.length ? d.count / this.scopedBookings.length * 100 : 0); const part = `${d.color} ${start}% ${end}%`; start = end; return part; }).join(',') + ')';
    }
    async openBooking(booking: Booking) {
        this.selected.set(null);
        this.reason = '';
        this.nextStatus = '';
        this.notice.set('');
        this.error.set('');
        this.busy.set(true);
        try {
            const detail = this.demo() ? booking : await this.api.get<Booking>('/bookings/' + encodeURIComponent(booking.id));
            this.selected.set(detail);
            this.detailDialog?.nativeElement.showModal();
        }
        catch {
            this.error.set('Booking details could not be loaded. Please try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
    closeDetail() { this.detailDialog?.nativeElement.close(); this.selected.set(null); }
    async updateStatus() {
        const booking = this.selected();
        if (!booking || !this.canWrite || this.busy() || !this.reason.trim() || !this.nextStatus)
            return;
        this.busy.set(true);
        this.error.set('');
        try {
            await this.auth.write('/bookings/' + encodeURIComponent(booking.id) + '/status', { revision: booking.revision, status: this.nextStatus, reason: this.reason.trim() }, 'PATCH');
            this.closeDetail();
            await this.refresh();
            this.notice.set('Booking status updated successfully.');
        }
        catch (e) {
            this.error.set(e instanceof HttpErrorResponse && e.status === 409 ? 'This booking changed. Close and reopen it to review the latest details.' : 'Status could not be updated. Check the transition and try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
    exportBookings() {
        const cell = (value: unknown) => '"' + String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""') + '"';
        const rows = [['Booking', 'Route', 'Date', 'Time', 'Passengers', 'Service', 'Status'], ...this.filteredBookings.map(b => [b.bookingNumber, this.routeName(b.routeId), this.day(b.tripDate), b.departureTime, b.passengerTotal, this.label(b.serviceMode), this.label(b.status)])];
        const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `hyperlane-${this.demo() ? 'sample-' : ''}bookings.csv`;
        a.click();
        URL.revokeObjectURL(url);
    }
    preview() {
        this.error.set('');
        this.demo.set(true);
        this.profile.set({ id: 'preview', fullName: 'Alex Morgan', email: 'admin@hyperlanesolutions.com', role: 'super_admin', accountType: 'admin', companyName: null, phone: null, altPhone: null, address: null, emailVerified: true, phoneVerified: false });
        this.routes.set([
            { id: '1', route_name: 'Vancouver Airport → Whistler', active: true, direction: 'airport_to_city' },
            { id: '2', route_name: 'Whistler → Vancouver Airport', active: true, direction: 'city_to_airport' },
            { id: '3', route_name: 'Vancouver Airport → Squamish', active: true, direction: 'airport_to_city' },
        ]);
        this.vehicles.set([
            { id: '1', unit_number: 'HL-001', plate_number: 'BC 4829', make_model: 'Mercedes-Benz Sprinter', passenger_capacity: 14, active: true, colour: 'Black' },
            { id: '2', unit_number: 'HL-002', plate_number: 'BC 7261', make_model: 'Ford Transit', passenger_capacity: 12, active: true, colour: 'White' },
            { id: '3', unit_number: 'HL-003', plate_number: 'BC 3918', make_model: 'Mercedes-Benz Sprinter', passenger_capacity: 14, active: false, colour: 'Silver' },
        ]);
        this.trips.set(['07:30', '09:00', '10:30', '12:00', '14:30', '16:00', '17:30', '19:00'].map((time, i) => ({ id: String(i + 1), route_id: String(i % 3 + 1), trip_date: this.today, departure_time: time, seat_capacity: 14, driver_id: i === 3 ? null : String(i + 10), vehicle_id: i === 3 || i === 5 ? null : String(i % 2 + 1), status: i < 2 ? 'completed' : 'scheduled', active: true, fare_cents: 7500, booking_cutoff_minutes: 60 })));
        const names = ['Olivia Bennett', 'James Wilson', 'Sophia Chen', 'Liam Anderson', 'Emma Thompson', 'Noah Patel', 'Amelia Garcia', 'Ethan Brooks'];
        this.bookings.set(Array.from({ length: 36 }, (_, i) => ({ id: String(i + 1), bookingNumber: `HL-${String(2048 + i)}`, bookerName: names[i % 8], bookerEmail: names[i % 8].toLowerCase().replace(' ', '.') + '@example.com', bookerPhone: '+1 604 555 0100', passengerTotal: i % 4 + 1, routeId: String(i % 3 + 1), tripId: String(i % 8 + 1), tripDate: this.today, departureTime: this.trips()[i % 8].departure_time, serviceMode: i % 5 === 0 ? 'private_charter' : 'shuttle', status: i < 7 ? 'pending_confirmation' : i < 25 ? 'confirmed' : i < 33 ? 'completed' : 'cancelled', paymentStatus: 'paid', revision: 0, pickupName: 'Vancouver International Airport', dropoffName: 'Whistler Village' })));
        this.navigate('Dashboard');
    }
    @HostListener('document:keydown.escape')
    escape() { this.mobileMenu = false; }
}
