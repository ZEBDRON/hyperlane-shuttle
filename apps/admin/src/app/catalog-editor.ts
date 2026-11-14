import { AfterViewInit, OnInit, Component, ElementRef, ViewChild, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminApi, CatalogItem, CatalogResource, Driver, Location, Route, Vehicle } from './admin-api';
type Values = Record<string, string | number | boolean>;
interface Field {
    key: string;
    label: string;
    kind?: 'number' | 'select' | 'date' | 'time' | 'textarea';
    required?: boolean;
    max?: number;
    min?: number;
    step?: string;
    pattern?: string;
    options?: {
        value: string;
        label: string;
    }[];
    locked?: boolean;
}
@Component({
    selector: 'app-catalog-editor', imports: [FormsModule],
    template: `
    <dialog #dialog class="booking-dialog editor-dialog" (cancel)="cancel($event)">
      <div class="dialog-heading"><div><span class="eyebrow">CATALOG MANAGEMENT</span><h2>{{ item() ? 'Edit' : 'Add' }} {{ singular }}</h2></div><button class="icon-button" aria-label="Close editor" [disabled]="busy()" (click)="close()"><i class="pi pi-times"></i></button></div>
      <form #form="ngForm" (ngSubmit)="form.valid && save()">
        @for (field of fields; track field.key) {
          <label [for]="field.key">{{ field.label }}{{ field.required ? ' *' : '' }}</label>
          @if (field.kind === 'select') {
            <select [id]="field.key" [name]="field.key" [(ngModel)]="values[field.key]" [required]="!!field.required" [disabled]="busy() || !!field.locked" (ngModelChange)="changed(field.key)"><option value="">{{ field.required ? 'Select an option' : 'Unassigned' }}</option>@for (option of field.options; track option.value) { <option [value]="option.value">{{ option.label }}</option> }</select>
          } @else if (field.kind === 'textarea') {
            <textarea [id]="field.key" [name]="field.key" [(ngModel)]="values[field.key]" [maxlength]="field.max || 4096" [disabled]="busy()"></textarea>
          } @else {
            <input [id]="field.key" [name]="field.key" [type]="field.kind || 'text'" [(ngModel)]="values[field.key]" [required]="!!field.required" [attr.min]="field.min" [attr.max]="field.kind === 'number' ? field.max : null" [attr.step]="field.step || (field.kind === 'number' ? '1' : null)" [maxlength]="field.kind === 'number' ? 255 : field.max || 255" [pattern]="field.pattern || '.*'" [disabled]="busy() || !!field.locked">
          }
        }
        <label class="checkbox-label"><input name="active" type="checkbox" [(ngModel)]="values['active']" [disabled]="busy()"> Active</label>
        @if (resource() === 'stops') { <label class="checkbox-label"><input name="is_default" type="checkbox" [(ngModel)]="values['is_default']" [disabled]="busy()"> Default pickup point</label> }
        @if (resource() === 'routes' && item()) { <p>To change route endpoints, create a separate route.</p> }
        @if (error()) { <div class="message error" role="alert">{{ error() }}</div> }
        <button class="button primary" [disabled]="busy() || !form.valid || !allowed()">{{ busy() ? 'Saving…' : item() ? 'Save changes' : 'Create ' + singular }}</button>
      </form>
    </dialog>
  `,
    styles: [`:host{display:contents} dialog input:not([type=checkbox]){display:block;width:100%;padding:10px;font:inherit;font-size:12px;color:#625173;border:1px solid #e4dcec;border-radius:6px}dialog form{border:0;margin:0}dialog .checkbox-label{display:flex;align-items:center;gap:8px}dialog .checkbox-label input{width:auto}dialog select:disabled{opacity:.7}dialog p{margin-top:14px}`],
})
export class CatalogEditor implements OnInit, AfterViewInit {
    private readonly api = inject(AdminApi);
    @ViewChild('dialog')
    dialog?: ElementRef<HTMLDialogElement>;
    readonly resource = input.required<CatalogResource>();
    readonly item = input<CatalogItem | null>(null);
    readonly allowed = input(false);
    readonly airports = input<Location[]>([]);
    readonly cities = input<Location[]>([]);
    readonly routes = input<Route[]>([]);
    readonly vehicles = input<Vehicle[]>([]);
    readonly drivers = input<Driver[]>([]);
    readonly saved = output<void>();
    readonly closed = output<void>();
    readonly busy = signal(false);
    readonly error = signal('');
    values: Values = {};
    get singular() { return ({ airports: 'airport', cities: 'city', stops: 'pickup point', routes: 'route', vehicles: 'vehicle', trips: 'trip' })[this.resource()]; }
    private options(rows: {
        id: string;
        active?: boolean;
    }[], name: (row: Record<string, unknown>) => string, key: string) {
        const result = rows.filter(row => row.active !== false || row.id === this.values[key]).map(row => ({ value: row.id, label: name(row as unknown as Record<string, unknown>) + (row.active === false ? ' (inactive)' : '') }));
        const selected = String(this.values[key] || '');
        if (selected && !result.some(option => option.value === selected))
            result.push({ value: selected, label: `Current assignment #${selected}` });
        return result;
    }
    get fields(): Field[] {
        const text = (key: string, label: string, required = false, max = 255): Field => ({ key, label, required, max });
        const select = (key: string, label: string, options: {
            value: string;
            label: string;
        }[], required = false, locked = false): Field => ({ key, label, kind: 'select', options, required, locked });
        const number = (key: string, label: string, min: number, max = 2147483647): Field => ({ key, label, kind: 'number', min, max, required: true });
        const airports = this.options(this.airports(), row => String(row['name']), 'airport_id');
        const cities = this.options(this.cities(), row => String(row['name']), 'city_id');
        switch (this.resource()) {
            case 'airports': return [text('name', 'Airport name', true), text('code', 'Airport code', false, 30), text('region_name', 'Region')];
            case 'cities': return [text('name', 'City name', true), select('airport_id', 'Associated airport', airports), text('region_name', 'Region')];
            case 'stops': return [text('name', 'Pickup point name', true), select('point_type', 'Location type', [{ value: 'airport', label: 'Airport' }, { value: 'city', label: 'City' }], true), select('owner_id', this.values['point_type'] === 'city' ? 'City' : 'Airport', this.options(this.values['point_type'] === 'city' ? this.cities() : this.airports(), row => String(row['name']), 'owner_id'), true), { key: 'address', label: 'Address', kind: 'textarea', max: 4096 }];
            case 'routes': return [text('route_name', 'Route name'), select('airport_id', 'Airport', airports, true, !!this.item()), select('city_id', 'City', cities, true, !!this.item()), select('direction', 'Direction', [{ value: 'airport_to_city', label: 'Airport → city' }, { value: 'city_to_airport', label: 'City → airport' }], true, !!this.item())];
            case 'vehicles': return [text('unit_number', 'Unit number', true, 100), text('plate_number', 'License plate', false, 100), text('make_model', 'Make and model'), text('colour', 'Colour', false, 100), number('passenger_capacity', 'Passenger capacity', 1), { key: 'description', label: 'Description', kind: 'textarea', max: 4096 }];
            case 'trips': return [select('route_id', 'Route', this.options(this.routes(), row => String(row['route_name'] || 'Route #' + row['id']), 'route_id'), true), { key: 'trip_date', label: 'Service date (Vancouver)', kind: 'date', required: true }, { key: 'departure_time', label: 'Departure time (Vancouver)', kind: 'time', required: true }, select('driver_id', 'Driver', this.options(this.drivers(), row => String(row['fullName']), 'driver_id')), select('vehicle_id', 'Vehicle', this.options(this.vehicles(), row => String(row['unit_number']) + ' · ' + String(row['passenger_capacity']) + ' seats', 'vehicle_id')), number('seat_capacity', 'Seat capacity', 1), { ...number('fare_dollars', 'Fare per passenger (CAD)', 0, 99999999.99), step: '0.01' }, number('booking_cutoff_minutes', 'Booking cutoff before departure (minutes)', 0), select('status', 'Trip status', ['scheduled', 'open', 'full', 'delayed', 'departed', 'completed', 'cancelled'].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) })), true)];
        }
    }
    ngOnInit() {
        const item = this.item() as unknown as Record<string, string | number | boolean | null> | null;
        this.values = { active: true, is_default: false, point_type: 'airport', direction: 'airport_to_city', status: 'scheduled', seat_capacity: 1, passenger_capacity: 1, fare_dollars: 0, booking_cutoff_minutes: 60 };
        for (const field of this.fields) {
            if (item?.[field.key] != null)
                this.values[field.key] = item[field.key] as string | number | boolean;
            else if (this.values[field.key] === undefined)
                this.values[field.key] = '';
        }
        if (item) {
            this.values['active'] = item['active'] !== false;
            this.values['is_default'] = !!item['is_default'];
            this.values['owner_id'] = String((item['point_type'] === 'city' ? item['city_id'] : item['airport_id']) || '');
            this.values['fare_dollars'] = Number(item['fare_cents'] || 0) / 100;
            this.values['departure_time'] = String(item['departure_time'] || '').slice(0, 5);
            this.values['trip_date'] = String(item['trip_date'] || '').slice(0, 10);
        }
    }
    ngAfterViewInit() { this.dialog?.nativeElement.showModal(); }
    changed(key: string) { if (key === 'point_type')
        this.values['owner_id'] = ''; }
    cancel(event: Event) { event.preventDefault(); if (!this.busy())
        this.close(); }
    close() { this.dialog?.nativeElement.close(); this.closed.emit(); }
    async save() {
        if (!this.allowed() || this.busy())
            return;
        const payload: Record<string, unknown> = { active: !!this.values['active'] };
        for (const field of this.fields) {
            const value = this.values[field.key];
            if (field.required && (value === '' || value == null || (typeof value === 'string' && !value.trim()))) {
                this.error.set('Complete all required fields.');
                return;
            }
            if (field.kind === 'number') {
                const numeric = Number(value);
                if (!Number.isFinite(numeric) || numeric < (field.min ?? 0) || numeric > (field.max ?? Infinity) || (field.key !== 'fare_dollars' && !Number.isInteger(numeric))) {
                    this.error.set('Enter a valid ' + field.label.toLowerCase() + '.');
                    return;
                }
                if (field.key === 'fare_dollars' && Math.abs(numeric * 100 - Math.round(numeric * 100)) > 0.000001) {
                    this.error.set('Use at most two decimal places for the fare.');
                    return;
                }
                payload[field.key === 'fare_dollars' ? 'fare_cents' : field.key] = field.key === 'fare_dollars' ? Math.round(numeric * 100) : numeric;
            }
            else if (value !== '' && value != null)
                payload[field.key] = typeof value === 'string' ? value.trim() : value;
        }
        if (this.resource() === 'stops')
            payload['is_default'] = !!this.values['is_default'];
        this.busy.set(true);
        this.error.set('');
        try {
            await this.api.saveCatalog(this.resource(), payload, this.item()?.id);
            this.dialog?.nativeElement.close();
            this.saved.emit();
        }
        catch (error) {
            const message = error instanceof HttpErrorResponse ? error.error?.message : null;
            this.error.set(Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : 'Changes could not be saved. Please try again.');
        }
        finally {
            this.busy.set(false);
        }
    }
}
