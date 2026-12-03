import { DatePipe, TitleCasePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, HostListener, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import type { AccountProfile, DriverTrip, Page } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient } from '@hyperlane-shuttle/shuttle-auth/client';
import { firstValueFrom } from 'rxjs';
import { DriverSession } from './driver-session';

@Component({
  selector: 'app-driver-workspace',
  imports: [RouterLink, RouterLinkActive, DatePipe, TitleCasePipe],
  templateUrl: './driver-workspace.html',
  styleUrl: './driver-workspace.scss',
})
export class DriverWorkspace implements OnInit {
  private readonly auth = inject(ShuttleAuthClient);
  private readonly session = inject(DriverSession);
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private loadVersion = 0;

  protected readonly showProfile = this.route.snapshot.data['profile'] === true;
  protected readonly tripId = signal<string | null>(null);
  protected readonly trip = signal<DriverTrip | null>(null);
  protected readonly schedule = signal<Page<DriverTrip> | null>(null);
  protected readonly profile = signal<AccountProfile | null>(null);
  protected readonly loading = signal(true);
  protected readonly signingOut = signal(false);
  protected readonly loadError = signal('');
  protected readonly signOutError = signal('');

  ngOnInit() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.tripId.set(params.get('tripId'));
      this.trip.set(null);
      this.schedule.set(null);
      void this.load();
    });
    const timer = setInterval(() => this.refreshVisible(), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  @HostListener('document:visibilitychange')
  protected refreshVisible() {
    if (document.visibilityState === 'visible' && !this.loading() && !this.signingOut()) {
      void this.load(this.schedule()?.page, true);
    }
  }

  protected async load(page = 1, background = false) {
    const version = ++this.loadVersion;
    const tripId = this.tripId();
    this.loading.set(true);
    if (!background) this.loadError.set('');
    const current = () => version === this.loadVersion && !this.destroyRef.destroyed;
    try {
      if (this.showProfile) {
        const profile = await this.session.profile();
        if (!current()) return;
        if (!profile) {
          await this.expireSession();
          return;
        }
        this.profile.set(profile);
      } else if (tripId) {
        const trip = await this.get<DriverTrip>('/driver/trips/' + encodeURIComponent(tripId));
        if (!current()) return;
        this.trip.set(trip);
      } else {
        const schedule = await this.get<Page<DriverTrip>>('/driver/trips', { page });
        if (!current()) return;
        this.schedule.set(schedule);
      }
      this.loadError.set('');
    } catch (error) {
      if (!current()) return;
      this.clearWorkspace();
      if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) {
        await this.expireSession();
      } else if (tripId && error instanceof HttpErrorResponse && error.status === 404) {
        this.loadError.set('This trip is no longer available to you. Check My trips for your current assignments.');
      } else {
        this.loadError.set('We could not load this page. Check your connection and try again.');
      }
    } finally {
      if (current()) this.loading.set(false);
    }
  }

  protected async signOut() {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    this.signOutError.set('');
    this.loadVersion += 1;
    this.clearWorkspace();
    try {
      await this.auth.logout();
      await this.router.navigate(['/login'], { replaceUrl: true });
    } catch {
      this.signOutError.set('We could not sign you out. Please try again.');
      this.loading.set(false);
    } finally {
      this.signingOut.set(false);
    }
  }

  private get<T>(path: string, params: Record<string, number> = {}) {
    return firstValueFrom(this.http.get<T>(this.auth.url(path), { withCredentials: true, params, timeout: 10_000 }));
  }

  private async expireSession() {
    this.clearWorkspace();
    await this.router.navigate(['/login'], { queryParams: { returnTo: this.router.url, expired: '1' }, replaceUrl: true });
  }

  private clearWorkspace() {
    this.trip.set(null);
    this.schedule.set(null);
    this.profile.set(null);
  }
}
