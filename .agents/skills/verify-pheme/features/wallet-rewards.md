# Wallet and rewards

Every user holds free Tartan Coins that can never be bought, sold or cashed
out. Once per Eastern day a user can claim up to 1,000 coins while under the
5,000 cap. Activity earns points, visit and win streaks and badges, shown on
Rewards, the Leaderboard and profiles.

## Sub-features

- `wallet-balance` shows the balance in the navbar and the bet form.
- `wallet-claim` claims the daily coins from the popup, within the cap.
- `rewards-tracks` shows tiers and badge artwork on `/rewards`.
- `rewards-badges` lets a user pick a badge that appears beside their name.
- `rewards-boards` ranks points, top climbers and hot streaks on `/leaderboard`.

## How to get to it (user POV)

- Sign in: the daily claim popup opens on the first eligible visit of the day.
- Choose the coin balance in the navbar (it leads to `/portfolio`).
- Open `/rewards` and `/leaderboard`, and their period and topic filters.

## Driving it with Playwright

Preconditions: baseline from the [index](README.md). Reset the claim with
`resetDailyClaim("user")` and opt into the popup with
`test.use({ claimPopup: "live" })`; otherwise it is marked as already seen.

- **Source.** `backend/routers/auth.py` (`/claim-daily`),
  `backend/routers/rewards.py`, `backend/routers/leaderboard.py`,
  `backend/services/leaderboard_badges.py`;
  daily claim: `frontend/src/features/daily-claim/` (banner, popup, claim state
  and the claim write), `frontend/src/lib/use-first-visit-today.ts`,
  `frontend/src/features/profile/mutations.ts` (the profile save, which never
  writes a claim, wallet or streak field into the cached account),
  `frontend/src/lib/api.ts`, `frontend/src/lib/types.ts`
  (`UserProfile`, the `GET /auth/me` snapshot); streaks:
  `frontend/src/features/streaks/` (flame, pill and the last-seven-days row),
  `frontend/src/lib/eastern-time.ts` (the Eastern clock),
  `frontend/src/app/profile/profile-streaks.tsx`;
  rewards: `frontend/src/app/rewards/`, `frontend/src/components/badge.tsx`,
  `frontend/src/components/badge-art.tsx`, `frontend/src/components/badge-icon.tsx`,
  `frontend/src/components/profile-badges.tsx`,
  `frontend/src/lib/query/queries/rewards.ts`,
  `frontend/src/lib/query/mutations/rewards.ts`; leaderboard:
  `frontend/src/app/leaderboard/`,
  `frontend/src/components/leaderboard-highlights.tsx`,
  `frontend/src/components/weekly-leaderboard.tsx`, `frontend/src/lib/points.ts`,
  `frontend/src/lib/query/queries/leaderboard.ts`; the claim, streak and
  points functions in `supabase/migrations/`.
- **Fixtures.** `setBalance` and `getBalance`, `resetDailyClaim`,
  `claimPopup`; `daily-claim/helpers.ts` (`popup`, `countClaimRequests`,
  `refetchAccount`) and the page clock (`page.clock.setFixedTime`) for the
  Eastern-day boundary.
- **Fast checks.** From `backend/`: `python -m pytest tests/test_rewards_tracks.py
  tests/test_leaderboard_badges.py tests/test_login_streaks.py
  tests/test_win_streaks.py tests/test_points_leaderboard.py
  tests/test_top_climbers.py tests/test_profile_save_contract.py`. From
  `frontend/`: `pnpm exec vitest run src/features/daily-claim/daily-claim.test.ts
  src/features/profile/profile-save-cache.test.ts src/lib/__tests__/overlapping-writes.test.ts
  src/features/streaks/streak-week.test.ts src/lib/__tests__/first-visit-today.test.ts
  src/lib/__tests__/points-page.test.ts src/__tests__/badges.test.tsx`.
- **SQL.** `supabase/tests/login_streaks.sql`, `supabase/tests/win_streaks.sql`,
  `supabase/tests/points_leaderboard.sql` and `supabase/tests/top_climbers.sql`
  through the migration harness.
- **Browser.** `pnpm e2e e2e/daily-claim/ e2e/rewards/ e2e/leaderboard/
  e2e/filter-paths/leaderboard.spec.ts`.
- **Observable result.** At a balance of 500 the popup offers `Claim 1,000
  Tartan Coins`; after the claim its heading reads `+1,000 Tartan Coins` and
  it shows `Balance 1,500.` Confirm the stored balance with
  `getBalance("user")`, and that a second `apiAs("user", "POST",
  "/api/auth/claim-daily")` returns 409 (`CLAIM_ALREADY_TODAY`).
  The Rewards badge spec holds a profile save while the selected row becomes
  pressed, then checks that a rejected swap restores the original selection.
  `GET /api/auth/me` confirms the equipped map after the rejection.

## Gotchas

- The claim follows the Eastern-time day. A browser in another time zone
  needs the page clock, not the machine clock.
- `setBalance` is a setup write. Prove a balance change through a claim, a
  bet or the UI.
- Copy must never suggest buying, selling or cashing out coins
  ([CONTRIBUTING.md section 4](../../../../CONTRIBUTING.md#4-rules-enforced-in-review)).
- Leaderboard and badge tests read every profile on the stack. A market left
  behind by a failed teardown changes their results; restart the disposable
  project before rerunning.
