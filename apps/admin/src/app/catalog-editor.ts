import { GooglePlaces } from './google-places';
import { AfterViewInit, OnDestroy, OnInit, Component, ElementRef, ViewChild, inject, input, output, signal } from '@angular/core';
import { LocationNameInput } from './location-name-input';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminApi, CatalogItem, CatalogResource, Driver, Location, PickupPoint, Vehicle } from './admin-api';
type Values = Record<string, string | number | boolean>;
interface Field {
    key: string;
    label: string;
    kind?: 'number' | 'select' | 'date' | 'time' | 'datetime-local' | 'textarea';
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
    selector: 'app-catalog-editor', imports: [FormsModule, LocationNameInput],
    template: `
    <dialog #dialog class="booking-dialog editor-dialog" aria-labelledby="catalog-editor-title" (cancel)="cancel($event)">
      <div class="dialog-heading"><div><span class="eyebrow">CATALOG MANAGEMENT</span><h2 id="catalog-editor-title">{{ item() ? 'Edit' : 'Add' }} {{ singular }}</h2></div><button class="icon-button" aria-label="Close editor" [disabled]="busy()" (click)="close()"><i class="pi pi-times"></i></button></div>
      @if (resource() === 'locations') { <p class="editor-help">{{ item() ? 'Update the name and availability of this location.' : 'Add a city or airport to your shuttle network. Pickup points can be added to either location type.' }}</p> }
      @if (resource() === 'stops') { <p class="editor-help">Add a pickup point to a city or airport. Choose the location it belongs to below.</p> }
      <form #form="ngForm" (ngSubmit)="form.valid && save()">
        @for (field of fields; track field.key) {
          <label [for]="field.key">{{ field.label }}{{ field.required ? ' *' : '' }}</label>
          @if (field.kind === 'select') {
            <select [id]="field.key" [name]="field.key" [(ngModel)]="values[field.key]" [required]="!!field.required" [disabled]="busy() || !!field.locked" (ngModelChange)="changed(field.key)"><option value="">{{ field.required ? 'Select an option' : 'Unassigned' }}</option>@for (option of field.options; track option.value) { <option [value]="option.value">{{ option.label }}</option> }</select>
          } @else if (field.kind === 'textarea') {
            <textarea [id]="field.key" [name]="field.key" [(ngModel)]="values[field.key]" [maxlength]="field.max || 4096" [disabled]="busy()"></textarea>
          } @else if (field.key === 'name' && (resource() === 'locations' || resource() === 'airports' || resource() === 'cities')) {
            <app-location-name-input (mapSelected)="selectMap($event)" (selectionPending)="placeSelecting.set($event)" [inputId]="field.key" [name]="field.key" [(ngModel)]="values[field.key]" [required]="!!field.required" [disabled]="busy()" [locationType]="locationType" />
          } @else {
            <input [id]="field.key" [name]="field.key" [type]="field.kind || 'text'" [(ngModel)]="values[field.key]" (ngModelChange)="changed(field.key)" [required]="!!field.required" [attr.min]="field.min" [attr.max]="field.kind === 'number' ? field.max : null" [attr.step]="field.step || (field.kind === 'number' ? '1' : null)" [maxlength]="field.kind === 'number' ? 255 : field.max || 255" [pattern]="field.pattern || '.*'" [disabled]="busy() || !!field.locked">
          }
        }
        @if (needsMap) {
          <fieldset class="map-location-fields"><legend>Map location *</legend>
            @if (resource() === 'stops') {
              <label for="stop-map-search">Find the exact pickup point</label>
              <app-location-name-input inputId="stop-map-search" name="mapSearch" [(ngModel)]="mapSearch" locationType="point" [disabled]="busy()" (mapSelected)="selectMap($event)" (selectionPending)="placeSelecting.set($event)" />
            }
            @if (mapReady) { <p class="map-confirmed"><i class="pi pi-map-marker"></i> {{ mapPlaceId ? 'Google Maps location selected.' : 'Coordinate pin entered.' }} <a [href]="mapUrl" target="_blank" rel="noopener noreferrer">View on Google Maps</a></p> }
            <p class="editor-help">{{ mapPlaceId && !coordinatesEditing ? 'Coordinates from Google Maps are locked to prevent accidental changes.' : 'Adjust the coordinates below to set the meeting pin.' }}</p>
            <label for="map-latitude">Latitude</label><input id="map-latitude" name="mapLatitude" type="number" step="any" min="-90" max="90" [(ngModel)]="mapLatitude" (ngModelChange)="coordinatesChanged()" [readonly]="!!mapPlaceId && !coordinatesEditing" [disabled]="busy()">
            <label for="map-longitude">Longitude</label><input id="map-longitude" name="mapLongitude" type="number" step="any" min="-180" max="180" [(ngModel)]="mapLongitude" (ngModelChange)="coordinatesChanged()" [readonly]="!!mapPlaceId && !coordinatesEditing" [disabled]="busy()">
            @if (mapPlaceId && !coordinatesEditing) { <button type="button" class="button manual-pin-button" [disabled]="busy() || placeSelecting()" (click)="useManualPin()"><i class="pi pi-pencil" aria-hidden="true"></i> Edit coordinates</button> }
            @if (loadingCoordinates()) { <p class="editor-help" role="status">Loading coordinates…</p> }
            @else if (coordinatesUnavailable()) { <p class="editor-help" role="status">Coordinates could not be loaded. Select a Google Maps suggestion or enter a pin.</p> }
            @else if (!mapReady) { <p class="editor-help">Select a Google Maps suggestion or enter both coordinates before saving.</p> }
          </fieldset>
        }
        @if (resource() !== 'trips') { <label class="checkbox-label"><input name="active" type="checkbox" [(ngModel)]="values['active']" [disabled]="busy()"> Active</label> }
        @if (resource() === 'stops') {
          <label for="stop-street-address">Stop address</label><input id="stop-street-address" name="street_address" maxlength="255" [(ngModel)]="values['street_address']" [disabled]="busy()">
          <label for="stop-meeting-instructions">Meeting instructions</label><input id="stop-meeting-instructions" name="meeting_instructions" maxlength="500" [(ngModel)]="values['meeting_instructions']" [disabled]="busy()">
          <label class="checkbox-label"><input name="is_default" type="checkbox" [(ngModel)]="values['is_default']" [disabled]="busy()"> Default pickup point</label>
        }

        @if (error()) { <div class="message error" role="alert">{{ error() }}</div> }
        <div class="editor-actions"><button type="button" class="button" [disabled]="busy()" (click)="close()">Cancel</button><button class="button primary" [disabled]="busy() || placeSelecting() || loadingCoordinates() || !form.valid || !allowed() || (needsMap && !mapReady)">{{ busy() ? 'Saving…' : item() ? 'Save changes' : 'Create ' + singular }}</button></div>
      </form>
    </dialog>
  `,
    styles: [`
      :host { display: contents; }
      .editor-dialog { padding: 28px; }
      .editor-dialog form { border: 0; margin: 20px 0 0; }
      .editor-dialog label { display: block; margin: 18px 0 8px; font-size: 13px; }
      .editor-dialog input:not([type=checkbox]), .editor-dialog select, .editor-dialog textarea {
        display: block; box-sizing: border-box; width: 100%; min-height: 44px;
        padding: 12px; font: inherit; font-size: 13px; color: var(--ink,#0f172a);
        border: 1px solid #a8b6c8; border-radius: 8px;
      }
      .editor-dialog input[readonly] { background: #f1f5f9; color: var(--muted,#526277); cursor: default; appearance: textfield; }
      .editor-dialog input[readonly]::-webkit-inner-spin-button, .editor-dialog input[readonly]::-webkit-outer-spin-button { appearance: none; margin: 0; }
      #map-latitude, #map-longitude { appearance: textfield; }
      #map-latitude::-webkit-inner-spin-button, #map-latitude::-webkit-outer-spin-button, #map-longitude::-webkit-inner-spin-button, #map-longitude::-webkit-outer-spin-button { appearance: none; margin: 0; }
      .manual-pin-button { margin-top: 14px; }
      .editor-dialog .checkbox-label { display: flex; align-items: center; gap: 10px; margin: 18px 0; }
      .editor-dialog .checkbox-label input { width: auto; margin: 0; }
      .editor-dialog select:disabled { opacity: .7; }
      .editor-help { margin: 12px 0 0; color: var(--muted,#526277); font-size: 13px; line-height: 1.6; }
      .map-location-fields { margin: 24px 0; padding: 8px 16px 18px; border: 1px solid #a8b6c8; border-radius: 8px; min-width: 0; }
      .map-location-fields legend { padding: 0 6px; font-size: 13px; }
      .map-location-fields > label:first-of-type { margin-top: 10px; }
      .editor-dialog .map-confirmed { margin: 14px 0 0; font-size: 13px; color: #063970; }
      .editor-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 12px; padding-top: 20px; margin-top: 24px; border-top: 1px solid var(--line,#e2e8f0); }
      .editor-dialog .editor-actions .button { width: auto; min-height: 44px; margin: 0; padding: 12px 18px; }
      @media (max-width: 540px) {
        .editor-dialog { padding: 20px; }
        .map-location-fields { padding: 8px 12px 16px; }
        .editor-dialog .editor-actions .button { flex: 1; }
      }
    `],
})
export class CatalogEditor implements OnInit, AfterViewInit, OnDestroy {
    private readonly api = inject(AdminApi);
    private readonly places = inject(GooglePlaces);
    @ViewChild('dialog')
    dialog?: ElementRef<HTMLDialogElement>;
    readonly resource = input.required<CatalogResource>();
    readonly item = input<CatalogItem | null>(null);
    readonly allowed = input(false);
    readonly defaultLocationType = input<'city' | 'airport'>('city');
    readonly pickupLocation = input<Location | null>(null);
    readonly airports = input<Location[]>([]);
    readonly cities = input<Location[]>([]);
    readonly vehicles = input<Vehicle[]>([]);
    readonly drivers = input<Driver[]>([]);
    readonly saved = output<void>();
    readonly closed = output<void>();
    readonly busy = signal(false);
    readonly error = signal('');
    readonly placeSelecting = signal(false);
    readonly coordinatesUnavailable = signal(false);
    readonly loadingCoordinates = signal(false);
    values: Values = {};
    mapPlaceId = '';
    mapSearch = '';
    coordinatesEditing = false;
    private freshGoogleCoordinates = false;
    private coordinateLookupVersion = 0;
    mapLatitude: number | null = null;
    mapLongitude: number | null = null;
    get isNetworkLocation() { return ['locations', 'airports', 'cities'].includes(this.resource()); }
    get locationType() { return this.resource() === 'cities' || this.values['type'] === 'city' ? 'city' : 'airport'; }
    get needsMap() { return this.isNetworkLocation || this.resource() === 'stops'; }
    get mapReady() {
        return !!this.mapPlaceId || (this.mapLatitude != null && this.mapLongitude != null &&
            Number.isFinite(this.mapLatitude) && Number.isFinite(this.mapLongitude) &&
            Math.abs(this.mapLatitude) <= 90 && Math.abs(this.mapLongitude) <= 180);
    }
    get mapUrl() {
        const url = new URL('https://www.google.com/maps/search/');
        url.search = new URLSearchParams({ api: '1', query: this.mapPlaceId ? String(this.values['name'] || this.mapSearch || 'Location') : `${this.mapLatitude},${this.mapLongitude}`, ...(this.mapPlaceId ? { query_place_id: this.mapPlaceId } : {}) }).toString();
        return url.toString();
    }
    selectMap(map: { placeId: string; latitude?: number; longitude?: number } | null) {
        this.cancelCoordinateLookup();
        this.coordinatesEditing = false;
        this.coordinatesUnavailable.set(false);
        this.mapPlaceId = map?.placeId || '';
        this.mapLatitude = map?.latitude ?? null; this.mapLongitude = map?.longitude ?? null;
        this.freshGoogleCoordinates = this.mapLatitude != null && this.mapLongitude != null;
    }
    useManualPin() {
        this.cancelCoordinateLookup();
        this.coordinatesEditing = true;
        this.coordinatesUnavailable.set(false);
        this.error.set('');
    }
    coordinatesChanged() {
        this.cancelCoordinateLookup();
        this.coordinatesUnavailable.set(false);
        this.mapPlaceId = '';
        this.freshGoogleCoordinates = false;
    }

    get singular() { return ({ locations: 'location', airports: 'airport', cities: 'city', stops: 'pickup point', vehicles: 'vehicle', trips: 'trip' })[this.resource()]; }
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
    get tripStatusChoices(): string[] {
        const current = (this.item() as { status?: string } | null)?.status;
        const next: Record<string, string[]> = { draft: ['open', 'cancelled'], open: ['draft', 'departed', 'cancelled'], departed: ['completed'], completed: [], cancelled: [] };
        return current ? [current, ...(next[current] || [])] : ['draft', 'open'];
    }
    get fields(): Field[] {
        const text = (key: string, label: string, required = false, max = 255): Field => ({ key, label, required, max });
        const select = (key: string, label: string, options: {
            value: string;
            label: string;
        }[], required = false, locked = false): Field => ({ key, label, kind: 'select', options, required, locked });
        const number = (key: string, label: string, min: number, max = 2147483647): Field => ({ key, label, kind: 'number', min, max, required: true });
        const endpoint = (side: 'from' | 'to') => {
            const locations = [...this.cities().map(row => ({ ...row, type: 'city' })), ...this.airports().map(row => ({ ...row, type: 'airport' }))];
            const origin = locations.find(row => row.id === this.values['from_location_id']);
            const choices = side === 'to' && origin ? locations.filter(row => row.type !== origin.type) : locations;
            return this.options(choices, row => String(row['name']) + (row['type'] === 'airport' ? ' · Airport' : ' · City'), side + '_location_id');
        };
        switch (this.resource()) {
            case 'locations': return [select('type', 'Location type', [{ value: 'city', label: 'City' }, { value: 'airport', label: 'Airport' }], true, !!this.item()), text('name', 'Location name', true)];
            case 'airports': return [text('name', 'Airport name', true)];
            case 'cities': return [text('name', 'City name', true)];
            case 'stops': return [text('name', 'Pickup point name', true), select('point_type', 'Location type', [{ value: 'city', label: 'City' }, { value: 'airport', label: 'Airport' }], true), select('owner_id', this.values['point_type'] === 'city' ? 'City' : 'Airport', this.options(this.values['point_type'] === 'city' ? this.cities() : this.airports(), row => String(row['name']), 'owner_id'), true)];
            case 'vehicles': return [text('unit_number', 'Unit number', true, 100), text('plate_number', 'License plate', false, 100), text('make_model', 'Make and model'), text('colour', 'Colour', false, 100), number('passenger_capacity', 'Passenger capacity', 1), { key: 'description', label: 'Description', kind: 'textarea', max: 4096 }];
            case 'trips': return [select('from_location_id', 'From', endpoint('from'), true), select('to_location_id', 'To', endpoint('to'), true), { key: 'trip_date', label: 'Service date (Vancouver)', kind: 'date', required: true }, { key: 'departure_time', label: 'Departure time (Vancouver)', kind: 'time', required: true }, select('driver_id', 'Driver', this.options(this.drivers(), row => String(row['fullName']), 'driver_id')), select('vehicle_id', 'Vehicle', this.options(this.vehicles(), row => String(row['unit_number']) + ' · ' + String(row['passenger_capacity']) + ' seats', 'vehicle_id')), { ...number('fare_dollars', 'Fare per passenger (CAD)', 0, 99999999.99), step: '0.01' }, { key: 'estimated_departure_at', label: 'Estimated departure (optional, local time)', kind: 'datetime-local' }, select('status', 'Trip status', this.tripStatusChoices.map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) })), true)];
        }
    }
    ngOnInit() {
        this.cancelCoordinateLookup();
        this.coordinatesUnavailable.set(false);
        const item = this.item() as unknown as Record<string, string | number | boolean | null> | null;
        this.values = { active: true };
        this.freshGoogleCoordinates = false;
        this.coordinatesEditing = false;
        this.mapPlaceId = String(item?.['google_place_id'] || '');
        this.mapLatitude = item?.['latitude'] != null ? Number(item['latitude']) : null;
        this.mapLongitude = item?.['longitude'] != null ? Number(item['longitude']) : null;
        if (this.resource() === 'locations') this.values['type'] = this.defaultLocationType();
        if (this.resource() === 'stops') Object.assign(this.values, { point_type: this.pickupLocation()?.type || this.defaultLocationType(), owner_id: this.pickupLocation()?.id || '', is_default: false });
        if (this.resource() === 'vehicles') this.values['passenger_capacity'] = 1;
        if (this.resource() === 'trips') Object.assign(this.values, { status: 'draft', fare_dollars: 0 });
        for (const field of this.fields) {
            if (item?.[field.key] != null)
                this.values[field.key] = item[field.key] as string | number | boolean;
            else if (this.values[field.key] === undefined)
                this.values[field.key] = '';
        }
        if (item) {
            this.values['active'] = item['active'] !== false;
            if (this.resource() === 'stops') {
                this.values['is_default'] = !!item['is_default'];
                this.values['owner_id'] = String(item['location_id'] || '');
                this.values['street_address'] = item['street_address'] ?? '';
                this.values['meeting_instructions'] = item['meeting_instructions'] ?? '';
            }
            if (this.resource() === 'trips') {
                this.values['fare_dollars'] = Number(item['fare_cents'] || 0) / 100;
                this.values['departure_time'] = String(item['departure_time'] || '').slice(0, 5);
                this.values['trip_date'] = String(item['trip_date'] || '').slice(0, 10);
                this.values['estimated_departure_at'] = String(item['estimated_departure_at'] || '').replace(' ', 'T').slice(0, 16);
            }
        }
        const name = String(this.values['name'] || '').trim();
        this.mapSearch = item && this.resource() === 'stops' ? name : '';
        if (item && this.needsMap && (this.mapLatitude == null || this.mapLongitude == null)) {
            if (this.mapPlaceId || name) void this.restoreCoordinates(name);
        }
    }
    ngAfterViewInit() { this.dialog?.nativeElement.showModal(); }
    ngOnDestroy() { this.cancelCoordinateLookup(); }
    private cancelCoordinateLookup() {
        this.coordinateLookupVersion++;
        this.loadingCoordinates.set(false);
    }
    private async restoreCoordinates(name: string) {
        const version = this.coordinateLookupVersion;
        const placeId = this.mapPlaceId;
        const isPickupPoint = this.resource() === 'stops';
        this.loadingCoordinates.set(true);
        try {
            if (placeId) {
                try {
                    const coordinates = await this.places.coordinates(placeId);
                    if (version === this.coordinateLookupVersion) this.selectMap({ placeId, ...coordinates });
                    return;
                } catch (error) {
                    if (!isPickupPoint || !name) throw error;
                }
            }
            if (version !== this.coordinateLookupVersion) return;
            const owners = this.values['point_type'] === 'city' ? this.cities() : this.airports();
            const owner = isPickupPoint ? owners.find(location => location.id === this.values['owner_id']) : undefined;
            const type = isPickupPoint ? 'point' : this.locationType;
            const token = await this.places.session();
            if (version !== this.coordinateLookupVersion) return;
            const queries = owner ? [`${name}, ${owner.name}`, name] : [name];
            for (const query of queries) {
                const [prediction] = await this.places.search(query, type, token);
                if (version !== this.coordinateLookupVersion) return;
                if (!prediction) continue;
                const selection = await this.places.selection(prediction);
                if (version === this.coordinateLookupVersion) this.selectMap(selection);
                return;
            }
            this.coordinatesUnavailable.set(true);
        } catch {
            if (version === this.coordinateLookupVersion) this.coordinatesUnavailable.set(true);
        } finally {
            if (version === this.coordinateLookupVersion) this.loadingCoordinates.set(false);
        }
    }
    changed(key: string) {
        if (key === 'name' && this.resource() === 'stops' && this.loadingCoordinates()) {
            this.cancelCoordinateLookup();
            this.coordinatesUnavailable.set(false);
        }
        if (key === 'type') this.selectMap(null);
        if (key === 'point_type') { this.values['owner_id'] = ''; this.selectMap(null); this.mapSearch = ''; }
        if (key === 'owner_id') { this.selectMap(null); this.mapSearch = ''; }
        if (key === 'from_location_id') {
            const locations = [...this.cities().map(row => ({ ...row, type: 'city' })), ...this.airports().map(row => ({ ...row, type: 'airport' }))];
            const from = locations.find(row => row.id === this.values['from_location_id']);
            const to = locations.find(row => row.id === this.values['to_location_id']);
            if (from && to && from.type === to.type) this.values['to_location_id'] = '';
        }
    }
    cancel(event: Event) { event.preventDefault(); if (!this.busy())
        this.close(); }
    close() { this.cancelCoordinateLookup(); this.dialog?.nativeElement.close(); this.closed.emit(); }
    async save() {
        if (!this.allowed() || this.busy() || this.placeSelecting() || this.loadingCoordinates())
            return;
        if (this.needsMap && !this.mapReady) { this.error.set('Select a precise map location or enter valid latitude and longitude.'); return; }
        const payload: Record<string, unknown> = this.resource() === 'trips' ? { estimated_departure_at: null } : { active: !!this.values['active'] };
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
        if (this.needsMap) {
            const coordinates = { latitude: this.mapLatitude, longitude: this.mapLongitude };
            if (!this.mapPlaceId) {
                payload['map'] = coordinates;
            } else if (this.isNetworkLocation && this.freshGoogleCoordinates) {
                payload['map'] = { placeId: this.mapPlaceId, ...coordinates };
            } else {
                payload['map'] = { placeId: this.mapPlaceId };
            }
        }
        if (this.resource() === 'stops') {
            payload['is_default'] = !!this.values['is_default'];
            const existing = this.item() as PickupPoint | null;
            for (const key of ['street_address', 'meeting_instructions'] as const) {
                const value = String(this.values[key] ?? '').trim() || null;
                if (value !== (existing?.[key] ?? null)) payload[key] = value;
            }
        }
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
