import { Component, OnChanges, OnDestroy, forwardRef, inject, input, output, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import type { LocationType } from './admin-api';
import { GooglePlaces, PlacePrediction, placeSearchMessage } from './google-places';

@Component({
    selector: 'app-location-name-input',
    providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => LocationNameInput), multi: true }],
    template: `
      <input [id]="inputId()" type="text" role="combobox" autocomplete="off" maxlength="255"
        [value]="value" [disabled]="disabled" [attr.aria-busy]="loading()" [attr.aria-expanded]="suggestions().length > 0"
        [attr.aria-controls]="inputId() + '-suggestions'" aria-autocomplete="list"
        [attr.aria-activedescendant]="activeIndex >= 0 ? inputId() + '-option-' + activeIndex : null"
        [attr.aria-describedby]="inputId() + '-help'" placeholder="Search Google Maps or enter a location name"
        (input)="typed($any($event.target).value)" (keydown)="key($event)" (blur)="blur()">
      @if (suggestions().length) {
        <ul [id]="inputId() + '-suggestions'" role="listbox" aria-label="Google Maps locations">
          @for (prediction of suggestions(); track prediction.placeId; let i = $index) {
            <li role="option" [id]="inputId() + '-option-' + i" [attr.aria-selected]="activeIndex === i"
              [class.highlighted]="activeIndex === i" (pointerdown)="$event.preventDefault()" (click)="choose(prediction)">
              <strong>{{ prediction.mainText?.text }}</strong><small>{{ prediction.secondaryText?.text }}</small>
            </li>
          }
          <li class="attribution" role="presentation"><span translate="no">Google Maps</span></li>
        </ul>
      }
      <small [id]="inputId() + '-help'" class="help" role="status">{{ message() || (loading() ? 'Searching Google Maps…' : selected() ? 'Google Maps location selected.' : 'Select a suggestion to save its precise Google Maps reference.') }}</small>
    `,
    styles: [`:host{display:block}input{width:100%;padding:10px;font:inherit;font-size:13px;border:1px solid #a8b6c8;border-radius:6px;color:var(--ink,#0f172a)}input:focus-visible{outline:2px solid var(--primary,#063970);outline-offset:2px}ul{list-style:none;padding:4px;margin:6px 0;border:1px solid #a8b6c8;border-radius:8px;background:#fff;max-height:240px;overflow:auto}li[role=option]{padding:10px;cursor:pointer;border-radius:5px}li[role=option]:hover,.highlighted{background:var(--accent-soft,#eaf2fb)}strong,small{display:block}strong{font-size:13px}small{color:var(--muted,#526277);font-size:12px;line-height:1.5}.help{margin-top:6px}.attribution{padding:8px 10px;text-align:right;font-family:Roboto,sans-serif;font-weight:400;color:#5e5e5e;font-size:12px;white-space:nowrap}`],
})
export class LocationNameInput implements ControlValueAccessor, OnChanges, OnDestroy {
    private readonly places = inject(GooglePlaces);
    readonly inputId = input('location-name');
    readonly locationType = input<LocationType | 'point'>('city');
    readonly suggestions = signal<PlacePrediction[]>([]);
    readonly loading = signal(false);
    readonly mapSelected = output<{ placeId: string; latitude?: number; longitude?: number } | null>();
    readonly selectionPending = output<boolean>();
    readonly selected = signal(false);
    readonly message = signal('');
    value = '';
    disabled = false;
    activeIndex = -1;
    private version = 0;
    private timer?: ReturnType<typeof setTimeout>;
    private token?: object;
    private changed: (value: string) => void = () => undefined;
    private touched: () => void = () => undefined;
    writeValue(value: unknown) { this.cancel(); this.value = typeof value === 'string' ? value : ''; this.selected.set(false); }
    registerOnChange(fn: (value: string) => void) { this.changed = fn; }
    registerOnTouched(fn: () => void) { this.touched = fn; }
    setDisabledState(disabled: boolean) { this.disabled = disabled; if (disabled) this.cancel(); }
    ngOnChanges() { this.cancel(); this.token = undefined; this.selected.set(false); }
    ngOnDestroy() { this.cancel(); this.token = undefined; }
    private cancel() { this.version++; clearTimeout(this.timer); this.suggestions.set([]); this.activeIndex = -1; this.loading.set(false); this.selectionPending.emit(false); }
    typed(value: string) {
        if (this.disabled) return;
        this.mapSelected.emit(null);
        this.cancel(); this.value = value; this.changed(value); this.selected.set(false); this.message.set('');
        if (value.trim().length < 2) { this.token = undefined; return; }
        if (!this.places.configured) { this.message.set(placeSearchMessage({ code: 'MISSING_KEY' })); return; }
        const version = this.version;
        this.timer = setTimeout(() => void this.search(value.trim(), version), 300);
    }
    async search(query: string, version: number) {
        if (version !== this.version || this.disabled) return;
        this.loading.set(true);
        try {
            const token = this.token || await this.places.session();
            if (version !== this.version) return;
            this.token = token;
            const suggestions = await this.places.search(query, this.locationType(), token);
            if (version !== this.version) return;
            this.suggestions.set(suggestions);
            if (!suggestions.length) this.message.set('No matching places. Try another search or enter the name manually.');
        } catch (error) {
            if (version === this.version) this.message.set(placeSearchMessage(error));
        } finally { if (version === this.version) this.loading.set(false); }
    }
    async choose(prediction: PlacePrediction) {
        if (this.disabled) return;
        this.cancel();
        const version = this.version;
        this.token = undefined;
        this.selectionPending.emit(true);
        this.loading.set(true);
        try {
            const selection = await this.places.selection(prediction);
            const name = selection.name;
            if (version !== this.version) return;
            if (!name || name.length > 255) { this.message.set('Please enter a location name with 1–255 characters.'); return; }
            this.value = name; this.changed(name); this.mapSelected.emit({ placeId: selection.placeId, latitude: selection.latitude, longitude: selection.longitude }); this.touched(); this.selected.set(true); this.message.set('');
        } catch (error) {
            if (version === this.version) this.message.set(placeSearchMessage(error));
        } finally {
            if (version === this.version) { this.loading.set(false); this.selectionPending.emit(false); }
        }
    }
    key(event: KeyboardEvent) {
        const suggestions = this.suggestions();
        if (event.key === 'Escape' && (suggestions.length || this.loading())) { event.preventDefault(); event.stopPropagation(); this.cancel(); }
        if (!suggestions.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            this.activeIndex = this.activeIndex < 0 ? (event.key === 'ArrowDown' ? 0 : suggestions.length - 1) : (this.activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
        } else if (event.key === 'Enter' && this.activeIndex >= 0) { event.preventDefault(); void this.choose(suggestions[this.activeIndex]); }
        else if (event.key === 'Enter') { event.preventDefault(); }
    }
    blur() { this.touched(); this.cancel(); this.token = undefined; }
}
