# Contact

Anyone, signed in or not, can send a support, privacy or account-deletion
request from `/contact`. The backend emails it to a private inbox with the
requester as Reply-To. The inbox address never reaches the page, and a
failed delivery keeps the form filled so it can be sent again.

## Sub-features

- `contact-send` delivers each request type with its type in the subject.
- `contact-validate` flags missing or malformed fields before sending.
- `contact-retry` keeps the request after a failed delivery.
- `contact-privacy` keeps the recipient address out of pages, requests and responses.
- `contact-abuse` drops honeypot submissions and rate-limits senders.

## How to get to it (user POV)

- Open `/contact` directly, or follow its link from `/privacy-policy` or
  `/terms-of-service`.
- Choose a request type, fill in the fields and choose `Send request`.

## Driving it with Playwright

Preconditions: baseline from the [index](README.md). Managed servers point
the backend at the stack's test inbox (Mailpit): web on the API port plus 3,
SMTP on the API port plus 4 (45324 and 45325 for the repository's stack).

- **Source.** `backend/routers/contact.py`,
  `backend/services/contact_delivery.py`, `backend/config.py` (`contact_*`
  settings); `frontend/src/app/contact/`.
- **Fixtures.** `support/mailbox.ts`: `receivedMessage(token)`,
  `countMessages(token)` and `deleteMessages(ids)` read and clean the test
  inbox.
- **Fast checks.** From `backend/`: `pytest tests/test_contact.py`. From
  `frontend/`: `pnpm exec vitest run src/lib/__tests__/contact.test.ts`.
- **Browser.** `pnpm e2e e2e/contact/ e2e/error-toasts/contact.spec.ts
  e2e/page-gating/policies.spec.ts`.
- **Observable result.** A signed-out Support request answers 200 with
  `{"status": "received"}`, focuses the `Request sent` heading, and the test
  inbox holds exactly one message with subject `Pheme support request`,
  `Reply-To` set to the requester and the token from the message body.

## Gotchas

- If the form answers 503 in a managed run, check that the inbox publishes
  SMTP: `docker ps --filter name=supabase_inbucket_ --format "{{.Names}}\t{{.Ports}}"`.
  An inbox container started before SMTP was configured, as on a long-lived
  `pheme-issue36` project, publishes only its web port. Use your own
  disposable stack, or report the contact tests as blocked.
- A backend you start yourself reads `backend/.env`. Run
  `python scripts/configure_local_env.py --mail mailpit` first, or the form
  answers 503.
- Delete the messages a test receives; the next run counts messages by token.
