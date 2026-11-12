import type { ModuleWithProviders } from '@angular/core';
import { BsDropdownModule } from 'ngx-bootstrap/dropdown';

// ngx-intl-tel-input 17 calls this legacy API during module evaluation.
// ngx-bootstrap 22 provides dropdown services through its directives and root injector.
const dropdownModule = BsDropdownModule as typeof BsDropdownModule & {
  forRoot?: () => ModuleWithProviders<BsDropdownModule>;
};

dropdownModule.forRoot ??= () => ({ ngModule: BsDropdownModule });
