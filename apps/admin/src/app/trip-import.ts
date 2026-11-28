import { AfterViewInit, Component, ElementRef, ViewChild, inject, input, output, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminApi, Driver, Location, Vehicle } from './admin-api';
import { createTripTemplate, ImportedTrip, readTripWorkbook } from './trip-import-excel';

@Component({
  selector: 'app-trip-import',
  template: `
    <dialog #dialog class="booking-dialog trip-import-dialog" aria-labelledby="trip-import-title" (cancel)="cancel($event)">
      <div class="dialog-heading"><div><span class="eyebrow">BULK SCHEDULING</span><h2 id="trip-import-title">Import trips from Excel</h2></div><button class="icon-button" aria-label="Close import" [disabled]="busy()" (click)="close()"><i class="pi pi-times"></i></button></div>
      <p>Download the template, fill the <strong>Trips</strong> sheet using location names, then upload it here. Reference sheets list your current location names and optional driver/vehicle IDs.</p>
      <div class="trip-import-actions"><button class="button" type="button" [disabled]="busy() || downloading()" (click)="downloadTemplate()"><i class="pi pi-download"></i> {{ downloading() ? 'Preparing…' : 'Download template' }}</button><span>.xlsx · up to 500 trips · 2 MB maximum</span></div>
      <label class="trip-import-file" for="trip-workbook">Choose your completed workbook<input id="trip-workbook" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" [disabled]="busy()" (change)="selectFile($event)"></label>
      @if (fileName()) { <p class="trip-import-filename">{{ fileName() }}</p> }
      @if (message()) { <div class="message error" role="alert">{{ message() }}</div> }
      @if (errors().length) { <div class="message error" role="alert"><strong>Fix these issues and upload again.</strong><ul>@for (error of errors().slice(0, 30); track $index) { <li>{{ error }}</li> }</ul>@if (errors().length > 30) { <p>{{ errors().length - 30 }} more issues found.</p> }</div> }
      @if (rows().length) {
        <h3>{{ rows().length }} trips ready for review</h3><p>Preview of the first {{ rows().slice(0, 10).length }} trips. Nothing is saved until you select Import trips.</p>
        <div class="table-scroll"><table><thead><tr><th>FROM → TO</th><th>DATE</th><th>TIME</th><th>FARE (CAD)</th><th>STATUS</th></tr></thead><tbody>@for (row of rows().slice(0, 10); track $index) { <tr><td>{{ locationName(row.from_location_id) }} → {{ locationName(row.to_location_id) }}</td><td>{{ row.trip_date }}</td><td>{{ row.departure_time }}</td><td>{{ (row.fare_cents / 100).toFixed(2) }}</td><td>{{ row.status }}</td></tr> }</tbody></table></div>
      }
      <p class="readonly-note">Existing departures and duplicate rows are rejected. If any trip fails, the whole import is rolled back.</p>
      <div class="trip-import-footer"><button class="button" [disabled]="busy()" (click)="close()">Cancel</button><button class="button primary" [disabled]="busy() || !allowed() || !rows().length || !!errors().length" (click)="importTrips()">{{ busy() ? 'Processing…' : 'Import ' + rows().length + ' trips' }}</button></div>
    </dialog>
  `,
})
export class TripImport implements AfterViewInit {
  private readonly api = inject(AdminApi);
  @ViewChild('dialog') dialog?: ElementRef<HTMLDialogElement>;
  readonly locations = input<Location[]>([]);
  readonly drivers = input<Driver[]>([]);
  readonly vehicles = input<Vehicle[]>([]);
  readonly allowed = input(false);
  readonly closed = output<void>();
  readonly imported = output<number>();
  readonly busy = signal(false);
  readonly downloading = signal(false);
  readonly rows = signal<ImportedTrip[]>([]);
  readonly errors = signal<string[]>([]);
  readonly message = signal('');
  readonly fileName = signal('');
  private references() { return { locations: this.locations(), drivers: this.drivers(), vehicles: this.vehicles() }; }
  ngAfterViewInit() { this.dialog?.nativeElement.showModal(); }
  locationName(id: string) { return this.locations().find(location => location.id === id)?.name || id; }
  cancel(event: Event) { event.preventDefault(); if (!this.busy()) this.close(); }
  close() { if (!this.busy()) { this.dialog?.nativeElement.close(); this.closed.emit(); } }
  async downloadTemplate() {
    if (this.downloading()) return;
    this.downloading.set(true); this.message.set('');
    try {
      const buffer = await createTripTemplate(this.references());
      const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a'); link.href = url; link.download = 'Hyperlane_Trips_Template.xlsx'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { this.message.set('The template could not be downloaded. Please try again.'); }
    finally { this.downloading.set(false); }
  }
  async selectFile(event: Event) {
    if (this.busy() || !this.allowed()) return;
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    this.rows.set([]); this.errors.set([]); this.message.set(''); this.fileName.set(file?.name || '');
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 2 * 1024 * 1024) {
      this.message.set('Choose an .xlsx file smaller than 2 MB.'); return;
    }
    this.busy.set(true);
    try {
      const result = await readTripWorkbook(await file.arrayBuffer(), this.references());
      this.rows.set(result.trips); this.errors.set(result.errors);
    } catch (error) { this.message.set(error instanceof Error ? error.message : 'The workbook could not be read. Use the template and try again.'); }
    finally { this.busy.set(false); }
  }
  async importTrips() {
    if (this.busy() || !this.allowed() || !this.rows().length || this.errors().length) return;
    this.busy.set(true); this.message.set('');
    try {
      const result = await this.api.importTrips(this.rows());
      this.rows.set([]); this.dialog?.nativeElement.close(); this.imported.emit(result.imported);
    } catch (error) {
      const message = error instanceof HttpErrorResponse ? error.error?.message : null;
      this.message.set(Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : 'Import failed. Refresh the Trips list before retrying.');
    } finally { this.busy.set(false); }
  }
}
