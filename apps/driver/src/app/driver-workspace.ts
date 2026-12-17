import { DatePipe, TitleCasePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, HostListener, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { addDriverServiceDays, DRIVER_HISTORY_DAYS, driverServiceDate, type AccountProfile, type DriverNavigation, type DriverTrip, type Page } from '@hyperlane-shuttle/api-contracts';
import { ShuttleAuthClient } from '@hyperlane-shuttle/shuttle-auth/client';
import { combineLatest, firstValueFrom } from 'rxjs';
import { DriverSession } from './driver-session';
import { DriverStopList, type DriverProgress } from './driver-stop-list';

@Component({
  selector: 'app-driver-workspace',
  imports: [RouterLink, RouterLinkActive, DatePipe, TitleCasePipe, DriverStopList],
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
  private readonly requestedDate = signal<string | null>(null);

  protected readonly showProfile = this.route.snapshot.data['profile'] === true;
  protected readonly tripId = signal<string | null>(null);
  protected readonly manifest = signal<DriverNavigation | null>(null);
  protected readonly savingProgress = signal(false);
  protected readonly progressError = signal('');
  protected readonly editingDeparture = signal(false);
  protected readonly savingDeparture = signal(false);
  protected readonly departureError = signal('');
  protected readonly departureSaved = signal(false);
  protected readonly today = signal(driverServiceDate());
  protected readonly oldestDate = computed(() => addDriverServiceDays(this.today(), -DRIVER_HISTORY_DAYS));
  protected readonly selectedDate = computed(() => {
    const date = this.requestedDate();
    return date && date >= this.oldestDate() ? date : this.today();
  });
  protected readonly schedule = signal<Page<DriverTrip> | null>(null);
  protected readonly profile = signal<AccountProfile | null>(null);
  protected readonly loading = signal(true);
  protected readonly signingOut = signal(false);
  protected readonly loadError = signal('');
  protected readonly signOutError = signal('');

  ngOnInit() {
    combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(([params, query]) => {
      const date = query.get('date');
      this.requestedDate.set(date && this.validDate(date) ? date : null);
      this.tripId.set(params.get('tripId'));
      this.manifest.set(null);
      this.savingProgress.set(false);
      this.progressError.set('');
      this.editingDeparture.set(false);
      this.savingDeparture.set(false);
      this.departureError.set('');
      this.departureSaved.set(false);
      this.schedule.set(null);
      void this.load();
    });
    const timer = setInterval(() => this.refreshVisible(), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  @HostListener('document:visibilitychange')
  protected refreshVisible() {
    if (document.visibilityState === 'visible' && !this.loading() && !this.signingOut() &&
        !this.savingDeparture() && !this.savingProgress()) {
      void this.load(this.schedule()?.page, true);
    }
  }

  protected async load(page = 1, background = false) {
    const version = ++this.loadVersion;
    const tripId = this.tripId();
    const previousDate = this.selectedDate();
    this.today.set(driverServiceDate());
    const date = this.selectedDate();
    if (date !== previousDate) {
      this.schedule.set(null);
      page = 1;
    }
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
        const manifest = await this.get<DriverNavigation>('/driver/trips/' + encodeURIComponent(tripId) + '/navigation');
        if (!current()) return;
        this.manifest.set(manifest);
        if (manifest.trip.status !== 'open' || !manifest.trip.departureTime) this.editingDeparture.set(false);
      } else {
        const schedule = await this.get<Page<DriverTrip>>('/driver/trips', { date, page });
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

  protected async saveDeparture(estimatedDepartureAt: string) {
    const details = this.manifest();
    if (!details || this.loading() || this.savingDeparture() || this.savingProgress()) return;
    const { trip } = details;
    const version = this.loadVersion;
    const current = () => version === this.loadVersion && !this.destroyRef.destroyed;
    this.savingDeparture.set(true);
    this.departureError.set('');
    this.departureSaved.set(false);
    try {
      const updated = await this.auth.write<Pick<DriverTrip, 'estimatedDepartureAt'>>(
        '/driver/trips/' + encodeURIComponent(trip.id) + '/estimated-departure', { estimatedDepartureAt }, 'PATCH',
      );
      if (!current()) return;
      this.manifest.set({ ...details, trip: { ...trip, ...updated } });
      this.editingDeparture.set(false);
      this.departureSaved.set(true);
    } catch (error) {
      if (!current()) return;
      if (error instanceof HttpErrorResponse) {
        if (error.status === 401 || error.status === 403) {
          await this.expireSession();
          return;
        }
        if (error.status === 404) {
          this.savingDeparture.set(false);
          await this.load();
          return;
        }
        if ((error.status === 400 || error.status === 409) && typeof error.error?.message === 'string') {
          this.departureError.set(error.error.message);
          return;
        }
      }
      this.departureError.set('Could not update the estimated departure. Please try again.');
    } finally {
      if (current()) this.savingDeparture.set(false);
    }
  }

  protected async saveProgress({ passengerId, revision, action }: DriverProgress) {
    const tripId = this.tripId();
    if (!tripId || !this.manifest() || this.loading() || this.savingProgress() || this.savingDeparture()) return;
    const version = this.loadVersion;
    this.savingProgress.set(true);
    this.progressError.set('');
    try {
      await this.auth.write('/passengers/' + encodeURIComponent(passengerId) + '/transport', { tripId, revision, action }, 'PATCH');
    } catch (error) {
      if (version !== this.loadVersion || this.destroyRef.destroyed) return;
      if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) {
        await this.expireSession();
        return;
      }
      this.progressError.set('The update could not be confirmed. Check the refreshed stop before trying again.');
    } finally {
      if (version === this.loadVersion && !this.destroyRef.destroyed) {
        await this.load();
        if (version + 1 === this.loadVersion && !this.destroyRef.destroyed) this.savingProgress.set(false);
      }
    }
  }

  protected shiftDate(days: number) {
    this.selectDate(addDriverServiceDays(this.selectedDate(), days));
  }

  protected selectDate(date: string) {
    if (!this.validDate(date) || date < this.oldestDate()) return;
    const selected = date === this.today() ? null : date;
    void this.router.navigate(['/trips'], { queryParams: { date: selected } });
  }

  private validDate(date: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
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

  private get<T>(path: string, params: Record<string, string | number> = {}) {
    return firstValueFrom(this.http.get<T>(this.auth.url(path), { withCredentials: true, params, timeout: 10_000 }));
  }

  private async expireSession() {
    this.clearWorkspace();
    await this.router.navigate(['/login'], { queryParams: { returnTo: this.router.url, expired: '1' }, replaceUrl: true });
  }

  private clearWorkspace() {
    this.manifest.set(null);
    this.schedule.set(null);
    this.profile.set(null);
  }
}
