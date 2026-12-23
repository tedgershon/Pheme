# Session, roles and account

A visitor signs in with a CMU account, keeps the session across reloads and
sees only the pages and controls their role allows: guest, `user`, `admin`
or `super_admin`. Admins can preview the app as a user, and super admins
change roles. Signed-in users edit their username, display name and photo.

## Sub-features

- `session-gates` redirects protected pages before rendering (section 5).
- `session-controls` shows each control per role and state (section 6).
- `session-preview` hides admin controls while an admin previews as a user.
- `session-expiry` refreshes a rejected token once, then sends the user to `/sign-in`.
- `roles-directory` lists accounts and changes roles on `/admin/users`.
- `account-profile` edits names and the photo with an explicit save.

## How to get to it (user POV)

- Open `/sign-in`, or any protected page such as `/portfolio` while signed out.
- Open `/admin`, `/admin/review` or `/admin/users` as each role.
- Choose the eye icon beside the notification bell (admins).
- Choose `Account menu`, then `Edit profile`.

## Driving it with Playwright

Preconditions: baseline from the [index](README.md).

- **Source.** `frontend/src/proxy.ts` (page gates),
  `frontend/src/lib/SessionProvider.tsx`, `frontend/src/app/layout.tsx` and
  `frontend/src/lib/server/supabase-server.ts` (the root layout reads the
  signed-in user from the session cookie on the server and passes it to
  `SessionProvider` as `initialUser`), `frontend/src/lib/stores/uiStore.ts`
  (preview), `frontend/src/app/sign-in/`, `frontend/src/app/profile/`,
  `frontend/src/app/admin/users/`, `frontend/src/lib/SessionGate.tsx`
  (first-login setup); profile: `frontend/src/components/profile-identity.tsx`,
  `frontend/src/components/profile-name-fields.tsx`,
  `frontend/src/components/username-setup.tsx`,
  `frontend/src/components/visibility-pill.tsx`,
  `frontend/src/components/person-avatar.tsx`, `frontend/src/lib/profile-photo.ts` (the order of photo uploads, the save and deletions), `frontend/src/lib/public-name.ts`,
  `frontend/src/lib/username.ts`, `frontend/src/lib/query/mutations/auth.ts`
  (profile save and setup, which copies only the saved profile fields into
  the cached account), `frontend/src/lib/api.ts` and `frontend/src/lib/types.ts`
  (`UserProfile` is the `GET /auth/me` snapshot, `ProfileSaveResult` what a
  profile save returns, `ProfileUpdateResult` the `PATCH` result with the
  photo it replaced and the current avatar revision); role preview:
  `frontend/src/components/role-preview-bar.tsx`,
  `frontend/src/components/role-preview-toggle.tsx`,
  `frontend/src/lib/role-preview.ts`; navigation:
  `frontend/src/components/navbar.tsx`, `frontend/src/components/navbar-menu.tsx`,
  `frontend/src/components/user-menu.tsx`, `frontend/src/lib/nav-links.ts`;
  user directory: `frontend/src/lib/query/queries/admin.ts`,
  `frontend/src/lib/query/mutations/admin.ts`; `backend/dependencies.py`
  (`get_current_user` and each route's database identity),
  `backend/database.py`, `backend/routers/auth.py`, `backend/routers/admin.py`
  (`/users`), `backend/services/username_policy.py`.
- **Fixtures.** `signInAs(role)`, `signOut()`, `apiAs(role | "anon", ...)`,
  `accessTokenFor(role)`; `describePage()` and `describeControl()` read the
  matrix tables.
- **Fast checks.** From `backend/`: `python -m pytest tests/test_endpoint_matrix.py
  tests/test_route_coverage.py tests/test_authorization_inventory.py
  tests/test_request_identity.py tests/test_event_loop.py
  tests/test_admin_user_directory.py tests/test_username_terms.py
  tests/test_profile_save_contract.py tests/test_profile_photo_save.py`. From
  `frontend/`: `pnpm exec vitest run src/__tests__/proxy.test.ts
  src/lib/__tests__/session-gate.test.tsx src/lib/__tests__/session-expiry.test.ts
  src/lib/__tests__/role-preview.test.ts
  src/lib/__tests__/profile-save-cache.test.ts src/lib/__tests__/overlapping-writes.test.ts src/lib/__tests__/profile-photo.test.ts src/lib/__tests__/avatar.test.ts`.
- **SQL.** `supabase/tests/signup_exceptions.sql`,
  `supabase/tests/admin_user_directory.sql`,
  `supabase/tests/private_andrew_ids.sql` through the migration harness.
- **Browser.** `pnpm e2e e2e/smoke/ e2e/page-gating/ e2e/controls/
  e2e/admin-users/ e2e/profile/ e2e/error-toasts/auth-claims.spec.ts
  e2e/daily-claim/profile-save.spec.ts`.
- **Permission boundary.** `pnpm e2e e2e/page-gating/admin.spec.ts -g "user → redirect"`:
  the first response to each admin page is already a redirect to `/`, and
  the browser shows the home page without the admin heading.
- **Observable result.** The `Account menu` button appears after `signInAs`
  and disappears after `signOut` and a reload; `apiAs("admin", "GET",
  "/api/auth/me")` returns `role: "admin"` and the anonymous call returns 401.
  A `PATCH` or `POST` to `/api/auth/profile` returns the stored profile only,
  with no wallet, claim or streak field. A `PATCH` also names the photo it
  replaced and returns `avatar_revision`. A `GET /api/auth/me` after it
  reports the account as before. A photo save that the API refuses leaves `avatar_url` and the files in `avatars/<user id>/` as they were, and its retry stores one new file; a photo file Storage refuses to delete is deleted by a later Save Changes (`e2e/profile/editor.spec.ts`).

## Gotchas

- `signInAs` sets the session cookies but does not navigate. Call
  `page.goto` afterwards.
- The role-preview toggle flips state. Click it only when it is in the
  opposite state, and remember a reload ends the preview.
- The matrix is the policy. If a page or control test fails, fix the code;
  change a cell only as a deliberate policy change with the doc.
- Real Google OAuth is not exercised; the fixtures sign in with passwords.
