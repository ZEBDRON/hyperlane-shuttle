import { HttpErrorResponse } from '@angular/common/http';

export function emailErrorMessage(error: unknown): string | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  const messages: Record<string, string> = {
    EMAIL_INVALID: 'Enter a valid email address.',
    EMAIL_PLACEHOLDER_NOT_ALLOWED: 'Use a real email address where you can receive booking updates.',
    EMAIL_DISPOSABLE_NOT_ALLOWED: 'Temporary or disposable email addresses are not accepted. Use your personal or business email.',
    EMAIL_DOMAIN_UNDELIVERABLE: 'This email domain cannot receive mail. Check the spelling or use a different email address.',
    EMAIL_VALIDATION_UNAVAILABLE: 'We could not validate your email right now. Please try again shortly.',
  };
  return Object.prototype.hasOwnProperty.call(messages, error.error?.code) ? messages[error.error.code] : undefined;
}
