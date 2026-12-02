import { Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-portal-home',
  imports: [RouterLink],
  templateUrl: './portal-home.html',
})
export class PortalHome {
  private readonly viewport = window.matchMedia('(max-width: 767px)');
  private rotation?: ReturnType<typeof setInterval>;
  readonly mobile = signal(this.viewport.matches);
  readonly menuOpen = signal(false);
  readonly slide = signal(0);
  readonly year = new Date().getFullYear();

  constructor() {
    const updateViewport = (event: MediaQueryListEvent) => {
      this.mobile.set(event.matches);
      this.selectSlide(0);
      this.closeMenu();
    };
    this.viewport.addEventListener('change', updateViewport);
    this.selectSlide(0);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(this.rotation);
      this.viewport.removeEventListener('change', updateViewport);
    });
  }

  selectSlide(index: number) {
    clearInterval(this.rotation);
    this.slide.set(index);
    if (!this.mobile()) {
      this.rotation = setInterval(() => this.slide.update(current => 1 - current), 5000);
    }
  }

  toggleMenu() { this.menuOpen.update(open => !open); }
  closeMenu(trigger?: HTMLButtonElement) {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    trigger?.focus();
  }
}
