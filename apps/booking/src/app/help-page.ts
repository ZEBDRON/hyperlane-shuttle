import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HelpContent } from './help-content';
import { MobileNavigation } from './mobile-navigation';

@Component({
  selector: 'app-help-page',
  imports: [RouterLink, HelpContent, MobileNavigation],
  template: `
    <div class="booking-page help-page">
      <header class="shuttle-top">
        <div class="shuttle-brand">
          <a class="shuttle-brand-home" href="https://hyperlane.ca/">
            <img src="hyperlane-logo.png" alt="">
            <span class="shuttle-brand-name">Hyperlane Shuttle</span>
          </a>
        </div>
        <app-mobile-navigation placement="header" />
        <nav aria-label="Booking"><a class="btn primary header-account-button" routerLink="/shuttle/book">Book</a></nav>
      </header>
      <main class="help-main"><app-help-content /></main>
      <footer class="shuttle-footer">Hyperlane Solutions Ltd. · Serving Terrace, Kitimat &amp; Prince Rupert, BC</footer>
    </div>
  `,
  styles: [`
    .help-page { display: flex; flex-direction: column; min-height: 100dvh; }
    .help-main { flex: 1; box-sizing: border-box; width: min(100%, 680px); margin: 2rem auto; padding: 1.5rem; border: 1px solid #e2e8f0; border-radius: 20px; background: #fff; box-shadow: 0 12px 30px rgb(15 23 42 / 6%); }
    @media (max-width: 900px) {
      .help-page { min-height: calc(100dvh - 76px - env(safe-area-inset-bottom, 0px)); }
      .help-main { width: calc(100% - 2rem); margin: 1rem auto; padding: 1rem; }
    }
  `],
})
export class HelpPage {}
