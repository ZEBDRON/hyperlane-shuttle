# Customer email policy

Staging and production enforce this policy automatically. Development bypasses the domain policy; API DTO email format validation still applies.

The vendored disposable-domain snapshot comes from https://github.com/disposable-email-domains/disposable-email-domains (CC0; license included), retrieved on 2026-11-27.

Refresh `disposable-email-domains.json` from the upstream `disposable_email_blocklist.conf`, normalize domains to lowercase ASCII/IDNA, review changes and run the email-policy tests before deploying. The list is bundled with Hyper Core and never fetched at request time.

Upstream source SHA-256: 00c87dbccd3c77e54d37d6d8e133e97647d98e60f37038c70ad6f9673de3a575

DNS checks send only the domain to the server's configured DNS resolver. No email addresses are sent to a third-party validation service. Domains must publish a non-null MX record. DNS failures block the operation with a retryable error. Results are cached briefly with bounded cache size and in-flight requests.

This rejects malformed, reserved, obvious placeholder and known disposable addresses, but does not prove that a particular inbox exists or belongs to the customer. That requires email verification. Do not treat this policy as setting `email_verified`.
