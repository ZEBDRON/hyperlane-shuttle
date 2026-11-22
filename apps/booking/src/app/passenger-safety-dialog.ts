import { DOCUMENT } from '@angular/common';
import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, inject, input, output } from '@angular/core';

export function passengerAgeGroups(ages: readonly (number | null)[]) {
  return {
    infants: ages.filter(age => Number.isInteger(age) && age! >= 0 && age! < 2).length,
    children: ages.filter(age => Number.isInteger(age) && age! >= 2 && age! < 12).length,
  };
}

@Component({
  selector: 'app-passenger-safety-dialog',
  template: `
    <dialog #dialog aria-labelledby="passenger-safety-title" aria-describedby="passenger-safety-intro" (cancel)="cancel($event)">
      <div class="notice-heading"><span class="notice-icon" aria-hidden="true"><i class="pi pi-info-circle"></i></span><h2 id="passenger-safety-title" tabindex="-1" autofocus>Before you continue</h2></div>
      <p id="passenger-safety-intro">Your passenger ages include {{ groups.infants && groups.children ? 'infants and children' : groups.infants ? 'an infant' : 'a child' }}. Please review the seat requirements.</p>
      @if (groups.infants) {
        <section aria-labelledby="infant-seat-title"><h3 id="infant-seat-title">Infants under 2 years</h3><p>Book a seat for every infant and bring an approved rear-facing infant car seat. You are responsible for correctly installing it.</p></section>
      }
      @if (groups.children) {
        <section aria-labelledby="child-seat-title"><h3 id="child-seat-title">Children aged 2–11</h3><p>Bring the appropriate child car seat or booster seat for each child. You are responsible for correctly installing it.</p></section>
      }
      <label class="notice-agreement"><input type="checkbox" [checked]="acknowledged" (change)="acknowledged = $any($event.target).checked"> <span>I will provide and correctly install the required car seat or booster seat.</span></label>
      <div class="notice-actions"><button type="button" class="notice-back" (click)="cancel()">Back to passenger details</button><button type="button" class="notice-continue" [disabled]="!acknowledged" (click)="confirmed.emit()">Continue</button></div>
    </dialog>
  `,
  styles: [`
    :host{display:contents}dialog{box-sizing:border-box;width:calc(100vw - 2rem);max-width:34rem;max-height:calc(100dvh - 2rem);margin:auto;padding:1.5rem;border:0;border-radius:20px;overflow-y:auto;overscroll-behavior:contain;background:#fff;color:#172b4d;box-shadow:0 24px 80px #0b214b40;font:inherit}dialog::backdrop{background:#0b214b99}.notice-heading{display:flex;align-items:center;gap:.75rem}h2{font-size:1.4rem;margin:0;color:#063970}.notice-icon{display:grid;place-items:center;width:40px;height:40px;flex:0 0 40px;border-radius:50%;background:#e8f1fc;color:#063970}p{font-size:1rem;line-height:1.6;margin:.75rem 0}section{background:#f3f7fc;border:1px solid #d9e4f2;border-radius:12px;padding:1rem;margin-top:1rem}h3{font-size:1rem;color:#063970;margin:0}section p{margin:.5rem 0 0}.notice-agreement{display:flex;align-items:flex-start;gap:.65rem;margin-top:1.25rem;font-size:1rem;line-height:1.5}.notice-agreement input{width:20px;height:20px;flex:0 0 20px;margin:2px 0 0;accent-color:#063970}.notice-actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.5rem}button{min-height:48px;padding:.75rem 1rem;border-radius:12px;font:inherit;font-weight:700;cursor:pointer}.notice-back{flex:1;background:#fff;color:#063970;border:1px solid #c5d5e8}.notice-continue{background:#063970;color:#fff;border:1px solid #063970}button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,input:focus-visible{outline:3px solid #4586d3;outline-offset:3px}@media(max-width:480px){dialog{padding:1.25rem}.notice-actions{flex-direction:column}.notice-actions button{width:100%}}
  `],
})
export class PassengerSafetyDialog implements AfterViewInit, OnDestroy {
  @ViewChild('dialog') private dialog?: ElementRef<HTMLDialogElement>;
  readonly ages = input.required<readonly (number | null)[]>();
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
  private readonly document = inject(DOCUMENT);
  private previousOverflow = '';
  acknowledged = false;
  get groups() { return passengerAgeGroups(this.ages()); }
  ngAfterViewInit() {
    this.previousOverflow = this.document.body.style.overflow;
    this.document.body.style.overflow = 'hidden';
    this.dialog?.nativeElement.showModal();
  }
  ngOnDestroy() {
    this.dialog?.nativeElement.close();
    this.document.body.style.overflow = this.previousOverflow;
  }
  cancel(event?: Event) { event?.preventDefault(); this.cancelled.emit(); }
}
