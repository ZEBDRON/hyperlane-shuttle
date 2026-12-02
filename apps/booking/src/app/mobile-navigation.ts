import { Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, PRIMARY_OUTLET, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';

@Component({
  selector: 'app-mobile-navigation',
  imports: [RouterLink],
  host: { '[class.desktop-navigation]': "placement() === 'header'" },
  template: `
    @if (visible()) {
      <nav class="mobile-navigation" [class.header-navigation]="placement() === 'header'"
        [attr.aria-label]="placement() === 'header' ? 'Primary navigation' : 'Mobile navigation'">
        @for (item of items; track item.key) {
          <a [routerLink]="item.path" [queryParams]="item.query"
            [class.active]="active() === item.key"
            [attr.aria-current]="active() === item.key ? 'page' : null">
            <i class="pi" [class]="item.icon" [class.account-icon]="item.key === 'account'" aria-hidden="true"></i>
            <span>{{ item.label }}</span>
          </a>
        }
      </nav>
    }
  `,
  styleUrl: './mobile-navigation.scss',
})
export class MobileNavigation {
  readonly placement = input<'bottom' | 'header'>('bottom');
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(
    filter(event => event instanceof NavigationEnd),
    map(() => this.router.parseUrl(this.router.url)),
  ), { initialValue: this.router.parseUrl(this.router.url) });
  private readonly path = computed(() =>
    this.url().root.children[PRIMARY_OUTLET]?.segments.map(segment => segment.path).join('/') ?? '',
  );
  readonly items = [
    { key: 'home', label: 'Home', icon: 'pi-home', path: '/', query: {} },
    { key: 'bookings', label: 'Bookings', icon: 'pi-list', path: '/account', query: { tab: 'bookings' } },
    { key: 'help', label: 'Help', icon: 'pi-question-circle', path: '/help', query: {} },
    { key: 'account', label: 'Account', icon: 'pi-user', path: '/account', query: { tab: 'profile' } },
  ];
  readonly visible = computed(() => this.path() !== '' && this.path() !== 'kiosk');
  readonly active = computed(() => {
    if (this.path() === 'help') return 'help';
    if (this.path().startsWith('login')) return 'account';
    if (this.path() !== 'account') return 'home';
    const tab = this.url().queryParams['tab'];
    if (tab === 'help') return 'help';
    if (tab === 'profile' || tab === 'passengers') return 'account';
    return 'bookings';
  });
}
