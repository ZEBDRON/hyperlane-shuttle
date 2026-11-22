# Phase 8 dispatch, reminders and background work

> Historical migration runbook: the enable/disable switches described here have been retired. Use the current [Hyper Core runtime configuration](../../apps/hyper-core/README.md#normal-runtime-configuration).


HyperCore writes dispatch history and recipient jobs in one transaction. Booking creation, status changes and verified card payment also queue customer notices when notifications are enabled. The worker processes the existing outbox, with expiring leases and bounded retries. A successful provider response means the provider accepted the message. A crash after provider acceptance can result in a retry, so delivery is at least once.

| Endpoint | Access and purpose |
| --- | --- |
| `GET /api/v1/admin/messages` | Staff, including read-only roles, can page through existing and new dispatch history. |
| `POST /api/v1/admin/messages` | Edit staff can enqueue a trip, booking or status broadcast. Send a session CSRF token and an `Idempotency-Key`. |

The message body takes `target` (`trip`, `booking` or `status`), its matching `tripId`, `bookingId` or `status`, plus `channel`, `subject` and `message`. Trip broadcasts target confirmed and pending-confirmation bookings. Channels are `email`, `sms`, `both` and `whatsapp`. The response distinguishes targeted bookings from queued channel deliveries. A duplicate contact receives one job per channel.

## Reminder and payment behavior

- Confirmed trips get the 24-hour reminder and one short reminder. The default short interval is two hours. Set `REMINDER_SHORT_INTERVAL_MINUTES=60` for the one-hour policy. Confirm the intended production schedule before switching the worker on.
- A reminder still due after downtime can send before departure. If the worker misses the 24-hour window and the short reminder is already due, it sends the short reminder only. The worker checks the current trip, departure, confirmation status and historical reminder flags before sending. It marks the flag after provider acceptance. A reschedule to another trip resets the flags and uses a new reminder key.
- The worker checks known Stripe Checkout Sessions periodically and uses the Phase 7 verification logic. It can also release a sufficiently old reservation whose Stripe creation was never started. A started attempt with no verified outcome remains held. Stripe webhooks continue to reconcile independently, and schedule GET requests have no payment side effects.
- Failed jobs remain in the outbox for review. After resolving the cause, an operator can retry the same failed job by clearing `failed_at`, resetting its attempt count and setting `available_at` to the current UTC time. Keep the original dedupe key. An exhausted reconciliation job blocks additional automatic jobs for that attempt until it is reviewed.

## Rollout

From the repository root, build and apply the additive message migration using the environment's migration account. It adds the WhatsApp channel to `shuttle_messages` and preserves its existing history and default.

```sh
cd /Users/sebinalbert/repos/hyperlane-shuttle
npm run hyper-core:build
HYPER_CORE_MESSAGES_MIGRATION=true node apps/hyper-core/scripts/run.cjs migrate development
```

Set only the required flags in the selected environment file. `WORKER_ENABLED` starts the worker. `NOTIFICATIONS_ENABLED` enables dispatch and booking notices. `REMINDERS_ENABLED` enables reminder generation. `PAYMENT_RECONCILIATION_ENABLED` enables background hold reconciliation and uses the Phase 7 payment tables and Stripe configuration.

Email uses SMTP and SMS uses Twilio. WhatsApp requires `WHATSAPP_ENABLED=true`, the Graph API version, phone-number ID, token, and an approved template with one body text parameter. Keep the sandbox enabled locally and allow only explicit recipients. Test all configured providers in staging with controlled recipients before enabling live delivery.

Start the worker in a separate terminal:

```sh
node apps/hyper-core/scripts/run.cjs worker development
```

Before enabling reminders or payment cleanup in staging or production, disable or hand off the PHP cron jobs and confirm one owner per workflow. Keep the Phase 7 webhook ownership coordinated separately.

## Legacy field review and verification

The local audit found one existing message with no `booking_id`, and five user-address rows with no `is_default` values set. HyperCore now uses `messages.booking_id` for single-booking dispatch. The audit found no current user-address default consumer. Standard stop `is_default` is a different field and remains in use. Retain both legacy columns until the deployed audit and compatibility window are complete.

Disposable MariaDB smoke checks covered repeat migration, dispatch idempotency, mocked SMTP/Twilio/WhatsApp, both reminder windows, cancelled booking filtering, Stripe reconciliation, never-started versus uncertain holds, and restart deduplication. Provider acceptance and cron ownership still need staging verification.
