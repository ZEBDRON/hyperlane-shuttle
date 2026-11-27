import { Component, OnDestroy, input, output, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { AddressPrediction, loadAddressPlaces, placesConfigured, readStreetAddress } from './address-places';

@Component({
  selector: 'app-address-search',
  imports: [ReactiveFormsModule],
  template: `
    <label [for]="inputId()">Address Line 1</label>
    <input [id]="inputId()" [formControl]="control()" type="text" maxlength="255" required
      [attr.autocomplete]="configured ? 'off' : 'address-line1'"
      [placeholder]="configured ? 'Start typing your street address' : 'Enter your street address'"
      [attr.role]="configured ? 'combobox' : null" [attr.aria-autocomplete]="configured ? 'list' : null"
      [attr.aria-expanded]="configured ? suggestions().length > 0 : null"
      [attr.aria-controls]="suggestions().length ? inputId() + '-results' : null"
      [attr.aria-activedescendant]="active() >= 0 ? inputId() + '-option-' + active() : null"
      [attr.aria-describedby]="inputId() + '-status'" [attr.aria-busy]="loading()"
      (input)="typed($any($event.target).value)" (keydown)="key($event)" (blur)="blur()">
    @if (suggestions().length) {
      <ul [id]="inputId() + '-results'" role="listbox" aria-label="Address suggestions">
        @for (prediction of suggestions(); track prediction.placeId; let i = $index) {
          <li role="option" [id]="inputId() + '-option-' + i" [attr.aria-selected]="active() === i"
            (pointerdown)="$event.preventDefault()" (click)="choose(prediction)">{{ prediction.text.toString() }}</li>
        }
        <li role="presentation" class="attribution" translate="no">Google Maps</li>
      </ul>
    }
    <small [id]="inputId() + '-status'" role="status">{{ message() || (loading() ? 'Searching Google Maps…' : '') }}</small>
  `,
  styles: [`
    :host { display: block; }
    ul { background: #fff; border: 1px solid #ccd5dc; border-radius: 8px; list-style: none; padding: 4px; margin: 6px 0; }
    li { padding: 10px; }
    li[role="option"] { cursor: pointer; border-radius: 5px; }
    li[role="option"]:hover, li[aria-selected="true"] { background: #eaf2fb; }
    .attribution { text-align: right; color: #5e5e5e; font: 400 12px Roboto, sans-serif; white-space: nowrap; }
    small { display: block; }
  `],
})
export class AddressSearch implements OnDestroy {
  readonly control = input.required<FormControl<string>>();
  readonly inputId = input.required<string>();
  readonly city = input.required<string>();
  readonly selected = output<{ addressLine1: string; postalCode: string }>();
  readonly selecting = output<boolean>();
  readonly configured = placesConfigured;
  readonly suggestions = signal<AddressPrediction[]>([]);
  readonly active = signal(-1);
  readonly loading = signal(false);
  readonly message = signal('');
  private timer?: ReturnType<typeof setTimeout>;
  private token?: object;
  private version = 0;
  private selectingAddress = false;

  typed(value: string) {
    this.close();
    this.message.set('');
    if (!this.configured || value.trim().length < 3) {
      this.token = undefined;
      return;
    }
    const version = this.version;
    this.timer = setTimeout(() => void this.search(value.trim(), version), 300);
  }

  private async search(value: string, version: number) {
    this.loading.set(true);
    try {
      const places = await loadAddressPlaces();
      if (version !== this.version) return;
      this.token ??= new places.AutocompleteSessionToken();
      const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: value + ', ' + this.city() + ', BC',
        includedRegionCodes: ['ca'],
        sessionToken: this.token,
      });
      if (version !== this.version) return;
      const addresses = suggestions.flatMap(result => result.placePrediction ? [result.placePrediction] : []);
      this.suggestions.set(addresses);
      if (!addresses.length) this.message.set('No matching addresses. You can enter it manually.');
    } catch {
      if (version === this.version) this.message.set('Google Places is unavailable. You can enter the address manually.');
    } finally {
      if (version === this.version) this.loading.set(false);
    }
  }

  async choose(prediction: AddressPrediction) {
    this.close();
    this.token = undefined;
    this.message.set('');
    this.loading.set(true);
    this.selectingAddress = true;
    this.selecting.emit(true);
    const version = this.version;
    try {
      const address = await readStreetAddress(prediction, this.city());
      if (version === this.version) this.selected.emit(address);
    } catch (error) {
      if (version === this.version) this.message.set(error instanceof Error && error.message === 'wrong-city'
        ? 'Choose an address in ' + this.city() + ', BC.'
        : 'Could not fill this address. Enter the street address manually.');
    } finally {
      if (version === this.version) this.close();
    }
  }

  key(event: KeyboardEvent) {
    const entries = this.suggestions();
    if (event.key === 'Escape') { this.close(); return; }
    if (!entries.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = this.active();
      this.active.set(index < 0 ? (event.key === 'ArrowDown' ? 0 : entries.length - 1)
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void this.choose(entries[Math.max(0, this.active())]);
    }
  }

  blur() {
    if (!this.selectingAddress) this.close();
    this.token = undefined;
  }

  close() {
    clearTimeout(this.timer);
    this.version++;
    this.suggestions.set([]);
    this.active.set(-1);
    this.loading.set(false);
    if (this.selectingAddress) {
      this.selectingAddress = false;
      this.selecting.emit(false);
    }
  }

  ngOnDestroy() { this.close(); }
}
