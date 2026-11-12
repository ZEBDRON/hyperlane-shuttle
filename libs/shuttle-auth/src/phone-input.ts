import './ngx-bootstrap-compat';
import { Component, forwardRef, Input, output } from '@angular/core';
import { AbstractControl, ControlValueAccessor, FormsModule, NG_VALIDATORS, NG_VALUE_ACCESSOR, Validator } from '@angular/forms';
import { CountryISO, ChangeData, NgxIntlTelInputModule, SearchCountryField } from 'ngx-intl-tel-input';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

let nextPhoneId = 0;

@Component({
  selector: 'shuttle-phone-input',
  imports: [FormsModule, NgxIntlTelInputModule],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => ShuttlePhoneInput), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => ShuttlePhoneInput), multi: true },
  ],
  template: `
    <ngx-intl-tel-input
      [ngModel]="value" (ngModelChange)="change($event)" [ngModelOptions]="{ standalone: true }"
      [inputId]="inputId" [preferredCountries]="preferredCountries" [selectedCountryISO]="canada"
      [searchCountryFlag]="true" [searchCountryField]="searchFields"
      [separateDialCode]="true" [enableAutoCountrySelect]="true" [phoneValidation]="true"
      [disabled]="disabled || readOnly" [maxLength]="32" (focusout)="onTouched()">
    </ngx-intl-tel-input>
  `,
})
export class ShuttlePhoneInput implements ControlValueAccessor, Validator {
  @Input() readOnly = false;
  readonly changed = output<string>();
  readonly inputId = 'shuttle-phone-' + nextPhoneId++;
  readonly preferredCountries = [CountryISO.Canada, CountryISO.UnitedStates, CountryISO.India];
  readonly canada = CountryISO.Canada;
  readonly searchFields = [SearchCountryField.Name, SearchCountryField.DialCode, SearchCountryField.Iso2];
  value: string | ChangeData = '';
  disabled = false;
  private onChange: (value: string) => void = () => undefined;
  onTouched: () => void = () => undefined;

  writeValue(value: string | null) { this.value = value ?? ''; }
  registerOnChange(fn: (value: string) => void) { this.onChange = fn; }
  registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(disabled: boolean) { this.disabled = disabled; }

  change(value: ChangeData | null) {
    this.value = value ?? '';
    const number = value?.e164Number || value?.number || '';
    this.onChange(number);
    this.changed.emit(number);
  }

  validate(control: AbstractControl) {
    return !control.value || parsePhoneNumberFromString(control.value)?.isValid() ? null : { phoneCountry: true };
  }
}
