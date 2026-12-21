# React state and effects

Derive values during render whenever current props, state, and query data
fully determine them. Rewards
normalizes `useMe().user.equipped_badges` during render. Copying that map into
component state would create a second value to update and roll back after
every save.

Run user-triggered writes in the handler that owns the interaction. The
notification bell starts its mark-read mutation when the user opens the menu.
Avoid setting a flag and watching it in an effect to replay that interaction.

Use the existing TanStack Query options and mutations for server data.
Rewards calls the profile mutation, which owns the optimistic update, success
merge, rollback, and reconciliation of the account query. Rewards keeps only
the track being saved as local interaction state. It pauses equipment changes
until the current save settles because each request replaces the whole map.

Use an effect when a committed render has to synchronize with something
outside React. `SessionProvider` subscribes to Supabase Auth and unsubscribes
on cleanup. `useClickOutside` attaches and removes a document listener. Keep
timers, subscriptions, and listeners paired with cleanup. DOM focus waits
for the target to exist, and the segmented control measures its active item
in a layout effect before paint.

Biome's `useExhaustiveDependencies` rule checks retained effects. A
notification effect of this form fails the rule because it omits the unread
state and the mutation. Adding the dependencies would make query or mutation
updates replay the write. Put it in the bell handler and keep the rule active.

```tsx
useEffect(() => {
  if (open && hasUnread) markAll.mutate();
}, [open]);
```

An effect that subscribes while a menu is open can depend on both the open
state and the handler, and can remove its own listener on close or unmount.
The navigation menu uses this pattern for Escape and restores button focus.

```tsx
useEffect(() => {
  if (!open) return;
  document.addEventListener("keydown", onKeyDown);
  return () => document.removeEventListener("keydown", onKeyDown);
}, [open, onKeyDown]);
```

See [React's effect guidance](https://react.dev/learn/you-might-not-need-an-effect).

## Notification open behavior

| Situation | Result |
| --- | --- |
| Open with a known positive unread count | Send one mark-all-read request. The list and count refresh when it settles. |
| Open with zero unread or a count that has not resolved | Open the list without writing. A count-query error with no cached value also leaves the write idle. An open can use a known cached count during a refetch. |
| Rerender while open | List loading, count polling, mutation updates, and other renders leave the write idle. |
| Close | Hide the list and clear its action error. A mark-read already sent can finish and refresh the cache. |
| Reopen | Evaluate the latest available count again. A positive count allows one attempt for the new open. |
| Mark-read failure | Refresh the count and list as usual and show the existing safe action error for the open that requested it. A subsequent eligible open can retry. |

## Effect ownership reviewed for #220

| Owner | Sites and behavior |
| --- | --- |
| Shared session and UI | `SessionProvider` manages Auth subscription and initial-session races. `use-click-outside` manages document mousedown. `segmented-control` measures the selected item. `global-error` reports the committed error to Sentry. |
| Notifications and navigation (#207 waves 1 and 2) | The notification bell handles the write on open and keeps the shared outside-click listener. `navbar-menu` manages the open-only Escape listener and returns focus. |
| Contact and daily claims (#207 wave 1) | `contact-form` focuses the committed confirmation. `use-first-visit-today` reads and records the Eastern-day marker in browser storage. `daily-claim-modal` opens when the marker and claim query make the popup eligible. |
| Profile, Rewards, and rankings (#207 waves 2 and 3) | `profile/edit` revokes its previous avatar object URL. Rewards derives badge equipment from the account query. The leaderboard's period countdown owns a minute timer and uses Eastern reset boundaries. |
| Market browsing and proposals (#207 wave 4) | `close-countdown` owns a minute timer. Market detail canonicalizes a legacy UUID URL in browser history after slug data arrives. The creation wizard loads a local draft before enabling persistence, captures the browser clock after hydration for the date bounds, and focuses or scrolls to the committed step. |
| Trading and resolution (#207 wave 5) | Market detail initializes the default multichoice chart selection as an editable set once options arrive. `use-dispute-voting` refreshes a tally when its deadline is stale. `use-resolution-countdown` schedules and clears deadline ticks. |
| Staff access (#207 wave 6) | The seven staff pages redirect when the role projected by `useMe` loses access, including during member preview. `proxy.ts` checks the actual stored role on entry, including super-admin access for the directory. The client redirects also cover in-place preview or role changes. Keep both checks and keep staff queries gated by the projected role. |
| Staff queues (#207 wave 6) | Dashboard queues refresh against an interval and scheduled transitions. Creator follow-up clamps pagination when a result's total shrinks. Review applies its notification query-parameter deep link after the queue loads and scrolls after the target commits. Resolve responds to a hash on load or `hashchange` and removes the listener. An adjudication card clears unconfirmed choices when it collapses. |
| Sign-in | The page reads the browser query string after hydration for the error, safe return route, and expired-session notice. |
