# Notifications

Signed-in users get notices about their markets, reviews, resolutions and
badge awards. The navbar bell shows the unread count; the list marks notices
read, links rows to markets, proposal review or Rewards, and deletes single rows.

## Sub-features

- `notif-count` shows `Notifications, N unread` on the bell and polls for changes.
- `notif-open` opens the list and marks unread notices read when the bell
  already has a positive unread count. A count that arrives while the list
  is open takes effect on the next open.
- `notif-follow` follows a market notice to its market and a badge award to Rewards.
  Review requests open the linked pending proposal even from another review.
- `notif-delete` removes one row and keeps the menu open.
- `notif-produce` creates notices from reviews, resolutions and rewards.

## How to get to it (user POV)

- Choose the bell in the navbar (a button named `Notifications` or
  `Notifications, N unread`).
- Choose a row, or press Enter on it, or tap it on a touch screen.
- Choose `Delete notification` beside a row.

## Driving it with Playwright

Preconditions: baseline from the [index](README.md).

- **Source.** `backend/routers/notifications.py`,
  `backend/notification_service.py`; `frontend/src/features/notifications/`
  (the bell menu, destination paths, queries and mutations); the notification
  triggers and inserts in `supabase/migrations/`.
- **Fixtures.** `e2e/notifications/destinations.spec.ts` inserts rows for `ROLE_IDS.user` or `ROLE_IDS.admin` with
  the service client and deletes them afterwards. To prove that an action
  produces a notice, perform the action instead (for example approve a
  proposal on `/admin/review`) and read `apiAs("user", "GET",
  "/api/notifications")`. The ordinary-close case reads an expired open
  market, then checks that the bell displays all resolution choices in full.
- **Fast checks.** From `frontend/`: `pnpm exec vitest run
  src/features/notifications/notification-paths.test.ts`. From `backend/`: the
  notification cells in `python -m pytest tests/test_endpoint_matrix.py`.
- **SQL.** `supabase/tests/review_notifications.sql` and
  `supabase/tests/governance_reward_notifications.sql` through the migration harness.
- **Browser.** `pnpm e2e e2e/notifications/ e2e/error-toasts/notifications.spec.ts`.
- **Observable result.** A seeded badge-award row opens `/rewards` with the
  menu closed, and `Delete notification` removes only that row. For the
  stored result, confirm with `apiAs("user", "GET", "/api/notifications")`
  that the deleted row is gone. The destination spec also counts read
  requests and checks `is_read` after opening, a rejected write, and retry.
  A review notification moves the Approve Market button to the newly submitted
  proposal while the admin is already on `/admin/review`.

## Gotchas

- A directly inserted row proves where the row leads, not that the backend
  creates it. Use the SQL tests or a real action for production of notices.
- The bell's name includes the unread count. Match it with a pattern such
  as `/^Notifications(, \d+ unread)?$/`.
- The unread count polls. Wait for the expected name instead of sleeping.
