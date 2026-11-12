import { Injectable, inject } from '@angular/core';
import { MessageService } from 'primeng/api';

@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly messages = inject(MessageService);

  success(detail: string, summary = 'Success') { this.show('success', summary, detail); }
  error(detail: string, summary = 'Error') { this.show('error', summary, detail); }
  warning(detail: string, summary = 'Please note') { this.show('warn', summary, detail); }
  info(detail: string, summary = 'Information') { this.show('info', summary, detail); }
  clear() { this.messages.clear('app'); }

  private show(severity: 'success' | 'error' | 'warn' | 'info', summary: string, detail: string) {
    if (!detail.trim()) return;
    this.messages.add({
      key: 'app', severity, summary, detail,
      life: severity === 'error' ? 10000 : 6000,
      closable: true,
    });
  }
}
