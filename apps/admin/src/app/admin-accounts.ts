import { Component, ElementRef, OnDestroy, OnInit, ViewChild, inject, input, signal } from '@angular/core';
import { createSuccessNotice } from './success-notice';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminApi, Administrator, AdministratorRole } from './admin-api';

@Component({
  selector: 'app-admin-accounts', imports: [FormsModule],
  template: `
    <section class="panel administrator-panel" aria-labelledby="administrators-title">
      <div class="panel-heading"><div><h2 id="administrators-title">Administrator access <span class="count">{{ total() }}</span></h2><p>Authorize Google accounts and manage their roles.</p></div><button type="button" class="button primary" [disabled]="!allowed() || saving()" (click)="open()"><i class="pi pi-plus" aria-hidden="true"></i> Add administrator</button></div>
      @if (!allowed()) { <p class="readonly-note">Administrator access management is available to superadmins.</p> }
      @if (error()) { <div class="message error" role="alert">{{ error() }}</div> }
      @if (notice.message()) { <div class="message success" role="status">{{ notice.message() }}</div> }
      <div class="administrator-filters">
        <label class="administrator-search"><span>Search administrators</span><span class="search-field"><i class="pi pi-search" aria-hidden="true"></i><input aria-label="Search administrators by name or email" placeholder="Name or Google email…" [(ngModel)]="search" maxlength="200" [disabled]="!allowed()" (ngModelChange)="filtersChanged(true)"></span></label>
        <label><span>Role</span><select [(ngModel)]="roleFilter" [disabled]="!allowed()" (ngModelChange)="filtersChanged()"><option value="">All roles</option>@for (role of roles; track role.value) { <option [value]="role.value">{{ role.label }}</option> }</select></label>
        <label><span>Access</span><select [(ngModel)]="activeFilter" [disabled]="!allowed()" (ngModelChange)="filtersChanged()"><option value="">All accounts</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
      </div>
      <div class="table-scroll"><table><thead><tr><th>ADMINISTRATOR</th><th>GOOGLE EMAIL</th><th>ROLE</th><th>ACCESS</th><th class="right">ACTION</th></tr></thead><tbody>
        @for (admin of administrators(); track admin.id) {
          <tr><td><strong>{{ admin.fullName }}</strong>@if (admin.id === currentAdminId()) { <small>Your account</small> }</td><td>{{ admin.email }}</td><td><span class="administrator-role">{{ roleLabel(admin.role) }}</span></td><td><span class="badge" [class.confirmed]="admin.active" [class.inactive]="!admin.active">{{ admin.active ? 'Active' : 'Inactive' }}</span></td><td class="right"><button type="button" class="review-button" [disabled]="!allowed() || saving() || admin.id === currentAdminId()" (click)="open(admin)">Manage access <i class="pi pi-arrow-up-right" aria-hidden="true"></i></button></td></tr>
        } @empty { <tr><td colspan="5"><div class="empty"><i class="pi pi-shield" aria-hidden="true"></i><strong>{{ loading() ? 'Loading administrators…' : error() ? 'Directory unavailable' : 'No administrators found' }}</strong><p>{{ search || roleFilter || activeFilter ? 'Try a different name, email, or filter.' : 'Approved Google accounts will appear here.' }}</p></div></td></tr> }
      </tbody></table></div>
      <div class="pagination"><span>Showing <strong>{{ total() ? (page - 1) * pageSize + 1 : 0 }}–{{ rangeEnd }}</strong> of <strong>{{ total() }}</strong> administrators</span><div><button class="page-button" aria-label="Previous administrators page" [disabled]="loading() || page === 1" (click)="changePage(page - 1)"><i class="pi pi-angle-left" aria-hidden="true"></i></button><span>Page {{ page }} of {{ pageCount }}</span><button class="page-button" aria-label="Next administrators page" [disabled]="loading() || page >= pageCount" (click)="changePage(page + 1)"><i class="pi pi-angle-right" aria-hidden="true"></i></button></div></div>
      <p class="administrator-footnote"><i class="pi pi-info-circle" aria-hidden="true"></i> Access requires Google sign-in. You cannot change your own role or access, and at least one active superadmin must remain.</p>
    </section>
    <dialog #editor class="booking-dialog administrator-dialog" aria-labelledby="administrator-editor-title" (cancel)="cancel($event)">
      <div class="dialog-heading"><div><span class="eyebrow">ADMINISTRATOR ACCESS</span><h2 id="administrator-editor-title">{{ editing() ? 'Manage access' : 'Add administrator' }}</h2></div><button type="button" class="icon-button" aria-label="Close administrator form" [disabled]="saving()" (click)="close()"><i class="pi pi-times" aria-hidden="true"></i></button></div>
      <form #form="ngForm" (ngSubmit)="form.valid && save()">
        @if (editing(); as admin) { <div class="administrator-identity"><strong>{{ admin.fullName }}</strong><span>{{ admin.email }}</span></div> } @else {
          <label for="admin-full-name">Full name</label><input id="admin-full-name" name="fullName" [(ngModel)]="fullName" required maxlength="255" autocomplete="name" [disabled]="saving()" placeholder="Naveen Mathew">
          <label for="admin-google-email">Google email</label><input id="admin-google-email" name="email" type="email" email [(ngModel)]="email" required maxlength="255" autocomplete="email" [disabled]="saving()" placeholder="name@hyperlane.ca">
          <p class="readonly-note">Use an approved Google email. Existing staging and production email restrictions apply. This authorizes sign-in; it does not create a Google account.</p>
        }
        <label for="admin-role">Role</label><select id="admin-role" name="role" [(ngModel)]="selectedRole" required [disabled]="saving()">@for (role of roles; track role.value) { <option [value]="role.value">{{ role.label }}</option> }</select>
        <p class="administrator-role-help">{{ roleHelp }}</p>
        @if (editing()) { <label for="admin-access">Access</label><select id="admin-access" name="active" [(ngModel)]="active" [disabled]="saving()"><option [ngValue]="true">Active — allow sign-in</option><option [ngValue]="false">Inactive — block sign-in</option></select><p class="readonly-note">Changes to roles or access invalidate existing sessions. The administrator will need to sign in again.</p> }
        @if (formError()) { <div class="message error" role="alert">{{ formError() }}</div> }
        <div class="administrator-form-actions"><button type="button" class="button" [disabled]="saving()" (click)="close()">Cancel</button><button type="submit" class="button primary" [disabled]="!allowed() || saving() || !form.valid || (!editing() && !fullName.trim())">{{ saving() ? 'Saving…' : editing() ? 'Save access' : 'Add administrator' }}</button></div>
      </form>
    </dialog>
  `,
})
export class AdminAccounts implements OnInit, OnDestroy {
  private readonly api = inject(AdminApi);
  @ViewChild('editor') editor?: ElementRef<HTMLDialogElement>;
  readonly allowed = input(false);
  readonly currentAdminId = input('');
  readonly administrators = signal<Administrator[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = createSuccessNotice();
  readonly formError = signal('');
  readonly editing = signal<Administrator | null>(null);
  readonly roles: { value: AdministratorRole; label: string; help: string }[] = [
    { value: 'read_only', label: 'Read only', help: 'View operational data without making changes.' },
    { value: 'dispatcher', label: 'Dispatcher', help: 'Manage bookings, trips, locations, and fleet.' },
    { value: 'airport_admin', label: 'Airport admin', help: 'Manage bookings, trips, locations, and fleet. Currently shares dispatcher permissions.' },
    { value: 'super_admin', label: 'Superadmin', help: 'Full operational access, including managing other administrators and account access.' },
  ];
  search = ''; roleFilter = ''; activeFilter = ''; page = 1; readonly pageSize = 15;
  fullName = ''; email = ''; selectedRole: AdministratorRole = 'read_only'; active = true;
  private requestVersion = 0;
  private destroyed = false;
  private timer?: ReturnType<typeof setTimeout>;
  ngOnInit() { void this.load(); }
  ngOnDestroy() { this.notice.clear(); this.destroyed = true; this.requestVersion++; clearTimeout(this.timer); this.editor?.nativeElement.close(); }
  roleLabel(role: AdministratorRole) { return this.roles.find(item => item.value === role)?.label || role; }
  get roleHelp() { return this.roles.find(item => item.value === this.selectedRole)?.help || ''; }
  get pageCount() { return Math.max(1, Math.min(1000, Math.ceil(this.total() / this.pageSize))); }
  get rangeEnd() { return Math.min(this.total(), this.page * this.pageSize); }
  async load() {
    if (!this.allowed() || this.destroyed) return;
    clearTimeout(this.timer);
    const version = ++this.requestVersion;
    this.loading.set(true); this.error.set('');
    try {
      const result = await this.api.administrators({ q: this.search.trim(), role: this.roleFilter, active: this.activeFilter, page: this.page, pageSize: this.pageSize });
      if (version !== this.requestVersion) return;
      this.administrators.set(result.items); this.total.set(result.total);
      if (this.page > this.pageCount) { this.page = this.pageCount; await this.load(); }
    } catch (error) { if (version === this.requestVersion) this.error.set(this.message(error, 'Administrator directory could not be loaded.')); }
    finally { if (version === this.requestVersion) this.loading.set(false); }
  }
  filtersChanged(debounce = false) {
    this.page = 1; this.requestVersion++; clearTimeout(this.timer);
    if (debounce) this.timer = setTimeout(() => void this.load(), 300); else void this.load();
  }
  changePage(page: number) { this.page = Math.min(Math.max(1, page), this.pageCount); void this.load(); }
  open(admin: Administrator | null = null) {
    if (!this.allowed() || this.saving() || admin?.id === this.currentAdminId()) return;
    this.editing.set(admin); this.fullName = ''; this.email = ''; this.selectedRole = admin?.role || 'read_only'; this.active = admin?.active ?? true;
    this.formError.set(''); this.notice.clear(); this.editor?.nativeElement.showModal();
  }
  close() { if (!this.saving()) this.editor?.nativeElement.close(); }
  cancel(event: Event) { event.preventDefault(); this.close(); }
  private message(error: unknown, fallback: string) {
    const message = error instanceof HttpErrorResponse ? error.error?.message : null;
    return Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : fallback;
  }
  async save() {
    const admin = this.editing();
    if (!this.allowed() || this.saving() || admin?.id === this.currentAdminId() || (!admin && (!this.fullName.trim() || !this.email.trim()))) return;
    this.saving.set(true); this.formError.set('');
    try {
      if (admin) await this.api.updateAdministrator(admin.id, { role: this.selectedRole, active: this.active });
      else await this.api.createAdministrator({ fullName: this.fullName.trim(), email: this.email.trim().toLowerCase(), role: this.selectedRole });
      if (this.destroyed) return;
      this.editor?.nativeElement.close();
      if (!admin) { this.page = 1; this.search = ''; this.roleFilter = ''; this.activeFilter = ''; }
      await this.load();
      if (this.destroyed) return;
      this.notice.show(admin ? `Access updated for ${admin.email}.` : 'Administrator added. They can now sign in with their approved Google account.');
    } catch (error) { if (!this.destroyed) this.formError.set(this.message(error, 'Administrator access could not be saved.')); }
    finally { this.saving.set(false); }
  }
}
