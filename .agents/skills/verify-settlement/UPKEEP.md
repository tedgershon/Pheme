# Keep the settlement model true to the code

`check_settlement.py` reads only the model. When a later migration replaces a
function the model describes, the checker keeps passing while it describes SQL
that no longer runs. This procedure finds every change to the code in
[SKILL.md section 5](SKILL.md#5-code-mapping), brings the mapping and the model
in line with that code, reruns the checks, and records per property whether
it still holds. Paths are from the repository root.

Edit only the verification: the model, the mapping, the replay and this
record. Change product code only when the task asks for it, in a separate
commit. Never weaken a property or a bound to make a check pass.

## When to run it

- **In a change (change-triggered).** CI runs
  `python scripts/skill_upkeep.py check --base origin/main` on every pull
  request. It fails when a new migration replaces, alters, drops or renames a
  tracked function, or touches one in a statement it cannot read. It also
  fails when a tracked Python name disappears, or when a row leaves Tracked
  code without a Retired tracking entry. Before opening a pull request
  that touches `supabase/migrations/` or the files in Tracked code, run
  `python scripts/skill_upkeep.py changes --base origin/main`. Follow the
  steps below for each settlement item it lists.
- **Catch-up (manual, no schedule).** `python scripts/skill_upkeep.py changes`
  lists everything since each property's recorded revision, including changes
  merged without this procedure. Run it before relying on a model result in a
  review, and after merges that touched migrations or the dispatcher.

Each property ends a pass with one status:

| Status | Meaning |
| --- | --- |
| `in-sync` | Nothing since the revision changes what the model describes, and every check passes. |
| `updated` | The code changed shape. The mapping or the model now describes it, and every check passes. |
| `bug` | The model describes the current code, and the code breaks the property. This is a finding about the code. |
| `blocked` | The model could not be brought in line, or a check could not run. The row says why. |

A property whose mapping was updated and that then fails is recorded as `bug`.

## Steps

1. **Run the checks as they are** before changing anything, and keep the output:
   `python scripts/formal/check_settlement.py`. A pass shows only that the old
   description still holds.
2. **List the changes.** Run `python scripts/skill_upkeep.py changes --diff`
   (catch-up) or add `--base origin/main` (in a change). For settlement, the
   output lists:
   - each new migration that replaces, alters, drops or renames a tracked
     function, with the effective definition before it and (`--diff`) the
     difference between the two. A function is its name and argument types,
     so a new overload is listed as an overload, not a replacement;
   - statements the scanner cannot resolve that may redefine one. For
     example, check the migration's search path for an unqualified name,
     or look up the column type for a `%TYPE` parameter. Compare the
     schema and input types with Tracked code before deciding whether
     the migration replaces the function or adds an overload;
   - new migrations that call a tracked function or change a settlement
     table or its triggers;
   - tracked Python names whose definition, or anything they reach in their
     module, changed: a constant such as `COMMUNITY_VOTE_QUORUM`, the
     `_TRANSITIONS` map or a helper. They are compared by syntax tree, so
     comments and formatting do not count. Also other backend functions that
     are new or changed and call a tracked RPC;
   - rows that left Tracked code since the revision. Their code is still
     checked for the range;
   - changes to the model, checker and replay, and the commits in the range.
3. **Classify each change from the code**, not from its commit message:
   - *No effect.* Every guard, lock, write and step boundary in section 5 is
     as it was. For example, a replacement that changes only a notification.
     Note why.
   - *Description stale.* A guard, lock, write, step boundary or reachable
     status changed, a new path reaches the settled state, or a bound no
     longer covers a reachable case. The model must change.
   - *Promise changed on purpose.* An issue, pull request or document says
     what a property promises is changing. Only then change the property, and
     record its old wording, its new wording and that evidence in the row.
   - *Promise may be broken.* Anything else. A failure after step 4 is a bug
     candidate.
4. **Update from the code, not from the result.**
   - In SKILL.md section 5, point each replaced function at its new effective
     definition, with its argument types. Add any function or value that now
     takes part in settlement. Point moved Python definitions at their new
     module, even when the old module still imports them. For a flagged SQL
     statement that leaves a tracked function unchanged, document why in
     Reviewed SQL. Update the lock line numbers and guards in the mapping
     table. To stop tracking something, move its row to Retired tracking
     with the reason and the deciding issue or pull request.
     `python scripts/skill_upkeep.py check --base origin/main` must pass
     afterwards.
   - In `scripts/formal/settlement_model.py`, change the actions to the new
     guards, locks and writes. Keep one indivisible step of the code as one
     step of the model. Keep the four properties and the bounds in SKILL.md
     section 4. If a bound must shrink, say so and why.
5. **Rerun and judge.**
   - `python scripts/formal/check_settlement.py`. The broken variants are the
     failure control: each must still break its property. When the change
     adds a guard worth protecting, add a variant that removes it.
   - When the model fails, `python scripts/formal/check_settlement.py
     --property <name>` checks one property at a time, so each property gets
     its own verdict. Walk each counterexample through the code. If one of
     its steps cannot happen in the code, the model is wrong: fix it and say
     what was wrong. If every step can happen, it is a bug. Keep the property,
     and report the counterexample in the code's terms, its harm and the
     commit that introduced it.
   - Real SQL: `python scripts/db/test_migrations.py`. If the witness changed,
     run `python scripts/formal/check_settlement.py --write-trace` first
     (SKILL.md section 6). The harness replays the witness
     (`settlement model trace replayed: 11 steps matched in PostgreSQL`), runs
     `supabase/tests/governance_*.sql` and races real finalizers
     (`scripts/db/governance_concurrency.py`). The witness is one behavior: a
     backroll, then two finalizers on an expired proposal with mixed sides.
     When the changed code is off that path, name the SQL test that reaches
     it. If none does, reproduce the counterexample on the migrated harness
     database with a throwaway script that ends in `ROLLBACK`, run under the
     harness's claim (`python scripts/db/stack_lock.py run --project
     pheme-migrations -- <command>`), and report its output. Do not commit that
     script in this pass.
6. **Record** each property's row in the sync record below:
   - its status, revision and one line of evidence;
   - for the revision, the full commit ID of the `main` commit the verified
     checkout started from, as `git merge-base origin/main HEAD` prints it.
     `check` refuses anything else: a branch, tag, `HEAD` or `HEAD~1` would
     move on to later commits, an abbreviated ID can become ambiguous, and a
     squash merge removes branch commits;
   - for a `blocked` property, its revision unchanged;
   - for each `bug`, an issue, linked in the row.
7. **Follow SKILL.md section 3 once as the next agent would.** Check that its
   commands still run and print what it says, including the state count in
   section 1.

## Report

```text
Settlement upkeep (<catch-up since <revision> | change against origin/main>, <cwd>):
- Before: check_settlement.py: <PASS/FAIL line>.
- Changes read: <migration or function>: <no effect | description stale | promise changed | may be broken>, because <code fact>.
- Verification changed: <mapping, model or variant change>, because <code fact>.
- After: check_settlement.py: <PASS/FAIL lines>; test_migrations.py: <replay line>, <SQL test that reaches the change>.
- <property>: <status> at <revision>. <for bug: counterexample in code terms, harm, introducing commit, issue>.
Not verified: <check>: <reason>. Resume with <command>.
```

State which failures were stale descriptions and which were bugs in the code.

## Sync record

| Property | Status | Revision | Evidence |
| --- | --- | --- | --- |
| `single_terminal_outcome` | in-sync | `cb9db234427d0d15a114cb559e6ce46d454f9038` | #274, 2026-12-22. Only comments changed in `settlement_model.py` and `check_settlement.py` (their syntax trees match origin/main's), so no guard, lock, write or step boundary moved. The model passed in 1,457,146 states, and `scripts/db/test_migrations.py` ran all 24 SQL files and printed `settlement model trace replayed: 11 steps matched in PostgreSQL`. |
| `no_duplicate_credit` | in-sync | `cb9db234427d0d15a114cb559e6ce46d454f9038` | #274, 2026-12-22. Only comments changed in `settlement_model.py` and `check_settlement.py` (their syntax trees match origin/main's), so no guard, lock, write or step boundary moved. The model passed in 1,457,146 states, and `scripts/db/test_migrations.py` ran all 24 SQL files and printed `settlement model trace replayed: 11 steps matched in PostgreSQL`. |
| `no_mixed_credit` | in-sync | `cb9db234427d0d15a114cb559e6ce46d454f9038` | #274, 2026-12-22. Only comments changed in `settlement_model.py` and `check_settlement.py` (their syntax trees match origin/main's), so no guard, lock, write or step boundary moved. The model passed in 1,457,146 states, and `scripts/db/test_migrations.py` ran all 24 SQL files and printed `settlement model trace replayed: 11 steps matched in PostgreSQL`. |
| `settlement_matches_outcome` | in-sync | `cb9db234427d0d15a114cb559e6ce46d454f9038` | #274, 2026-12-22. Only comments changed in `settlement_model.py` and `check_settlement.py` (their syntax trees match origin/main's), so no guard, lock, write or step boundary moved. The model passed in 1,457,146 states, and `scripts/db/test_migrations.py` ran all 24 SQL files and printed `settlement model trace replayed: 11 steps matched in PostgreSQL`. |
