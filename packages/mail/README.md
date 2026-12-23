# Mail adapters

More on the package page: [openprim.net/packages/mail](https://openprim.net/packages/mail)

The core validates messages and delegates delivery/retry to the selected adapter. Provider
idempotency does not replace a durable application job or a recorded delivery receipt.

## Resend

`makeResendAdapter({ apiKey, fetchImpl? })` from `@openprim/mail/resend` captures an
explicit key and optional native fetch implementation. It sends the original supported
message fields to the fixed Resend email endpoint, translates replyTo to reply_to, and
forwards the original optional Idempotency-Key header. No ambient provider key or base URL,
SDK logging, background retry or alternative recipient is introduced.

The request has a15-second deadline, refuses redirects and reads at most64KiB of JSON
acknowledgment. Only a valid actual message ID produces MailResult. Failed/unknown responses
throw existing MailProviderError with safe provider/status context, never provider body or
credentials. HTTP429/5xx and network/invalid acknowledgments are retryable classifications,
not an automatic retry. Keep the original message key when the durable queue retries.

Resend's external idempotency retention is24hours. The application must retain its delivery
receipt and decide how to handle longer unknown delivery; this adapter does not promise
unlimited exactly-once email. Reference: https://resend.com/docs/dashboard/emails/idempotency-keys
