import { Component } from '@angular/core';

@Component({
  selector: 'app-help-content',
  template: `
    <section aria-labelledby="help-heading">
      <h1 id="help-heading">How can we help?</h1>
      <p>Contact dispatch for help with your booking, payment, pickup, or account details.</p>
      <div class="help-actions">
        <a class="btn primary" href="tel:+12509224620"><i class="pi pi-phone" aria-hidden="true"></i> Call +1 250-922-4620</a>
        <a class="btn ghost" href="sms:+12509224620"><i class="pi pi-comment" aria-hidden="true"></i> Text dispatch</a>
        <a class="btn ghost" href="mailto:support@hyperlane.ca"><i class="pi pi-envelope" aria-hidden="true"></i> Email support</a>
      </div>
    </section>
  `,
  styles: [`
    h1 { margin: 0 0 .75rem; font-size: clamp(1.6rem, 4vw, 2rem); }
    p { color: #64748b; line-height: 1.6; }
    .help-actions { display: grid; gap: .75rem; margin-top: 1.5rem; }
    .help-actions .btn { gap: .6rem; min-height: 48px; text-align: center; white-space: normal; }
    a:focus-visible { outline: 3px solid #0a65a8; outline-offset: 3px; }
  `],
})
export class HelpContent {}
