import { Component, ViewEncapsulation } from '@angular/core';
import { ToastModule } from 'primeng/toast';

@Component({
  selector: 'shuttle-toast-host',
  imports: [ToastModule],
  template: `
    <p-toast key="app" position="top-right" [baseZIndex]="10000"
      [preventOpenDuplicates]="true"
      [breakpoints]="{ '640px': { width: 'calc(100vw - 2rem)', right: '1rem', left: '1rem' } }" />
  `,
  styleUrl: './toast-host.scss',
  encapsulation: ViewEncapsulation.None,
})
export class ToastHost {}
