import {
  hashKey,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

/**
 * Cache writes made by mutations: optimistic changes, the fields a response
 * confirms, and which mutation owns each change.
 *
 * Several mutations can change one cached value at the same time: a profile
 * save, a bet and a daily claim all write the `me` account. A late failure
 * must undo only its own change, so ownership is per change, never per value:
 *
 * - **What the cache shows.** The confirmed value (the last fetch, plus the
 *   fields completed mutations confirmed since) with each pending change
 *   applied on top, in the order the mutations started.
 * - **Success.** The change becomes part of the confirmed value, and then the
 *   fields the response confirms replace theirs. Later pending changes stay on
 *   top.
 * - **Failure.** The change is removed and the value recomputed from the
 *   confirmed value and the changes still pending. Nothing is restored from a
 *   snapshot, so a failure cannot undo another mutation's completed change.
 * - **Server values.** A write this module did not make, such as a refetch,
 *   becomes the confirmed value and ends every pending change on that key.
 *   An ended change is neither kept nor removed by its mutation; only the
 *   fields its response confirms are still written. The `onSettled`
 *   invalidation, which runs after success and failure, reconciles the rest.
 * - **Session change.** `endCacheWrites` (called by `resetAfterSessionChange`)
 *   ends every write, so a mutation from the previous session never writes
 *   into the cache again.
 *
 * Manual cache writes in mutation hooks follow these rules:
 *
 * - An optimistic change goes through `beginCacheWrite` in `onMutate`, with
 *   `rollback` in `onError` and `commit` in `onSuccess`. No hook snapshots and
 *   restores a whole value.
 * - The fields a mutation's own response confirms are written with
 *   `commit(confirmed)`, typed as part of the cached value. A response of
 *   another type is never cached as that value: a profile save copies only the
 *   fields it saved into the account (`mergeSavedProfileFields`, #183, #222).
 * - A response of the cached value's own type may replace it with
 *   `setQueryData` (starting community resolution returns the market), and a
 *   confirmed field may be patched into loaded lists with `setQueriesData` (a
 *   role change). Both are server values here.
 * - Everything else refreshes through `invalidators.ts` in `onSettled`.
 *
 * @example
 *   onMutate: async (vars) => ({
 *     writes: [
 *       await beginCacheWrite<UserProfile>(qc, queryKeys.me, (u) => ({
 *         tartan_coin_balance: u.tartan_coin_balance - vars.amount,
 *       })),
 *     ],
 *   }),
 *   onSuccess: (_d, _v, ctx) => commitWrites(ctx),
 *   onError: (_e, _v, ctx) => rollbackWrites(ctx),
 *   onSettled: () => invalidateAfterBet(qc, id),
 */

/** A change computed from the value it applies to; it returns only the fields it sets. */
export type CacheChange<T> = (current: T) => Partial<T>;

/** One mutation's write to one cached value. */
export interface PendingWrite {
  /** After success: the change becomes part of the confirmed value. */
  commit(): void;
  /** After failure: removes this change and nothing else. */
  rollback(): void;
}

export interface CacheWrite<T> extends PendingWrite {
  /** After success, also writes the fields `confirmed` returns from the response. */
  commit(confirmed?: CacheChange<T>): void;
}

/** What `onMutate` returns for a mutation that writes several keys. */
export type CacheWrites = { writes: PendingWrite[] };

/** The optimistic changes still pending on one cached value. */
interface Ledger {
  /** The value without pending changes; undefined when nothing is cached. */
  confirmed: object | undefined;
  /** In the order their mutations started. */
  pending: { change: CacheChange<object> }[];
  /** What this module last left in the cache, to notice writes it did not make. */
  shown: unknown;
  updates: number;
}

const ledgers = new WeakMap<QueryClient, Map<string, Ledger>>();

function ledgerFor(qc: QueryClient, hash: string): Ledger {
  let byKey = ledgers.get(qc);
  if (!byKey) {
    byKey = new Map();
    ledgers.set(qc, byKey);
  }
  let ledger = byKey.get(hash);
  if (!ledger) {
    ledger = {
      confirmed: undefined,
      pending: [],
      shown: undefined,
      updates: 0,
    };
    byKey.set(hash, ledger);
  }
  return ledger;
}

/** Takes in a write this module did not make: it is the server's value now. */
function catchUp(qc: QueryClient, key: QueryKey, ledger: Ledger) {
  const data = qc.getQueryData<object>(key);
  const updates = qc.getQueryState(key)?.dataUpdateCount ?? 0;
  if (data === ledger.shown && updates === ledger.updates) return;
  ledger.confirmed = data;
  ledger.pending = [];
}

function show(qc: QueryClient, key: QueryKey, ledger: Ledger) {
  let value = ledger.confirmed;
  if (value !== undefined) {
    for (const { change } of ledger.pending) {
      value = { ...value, ...change(value) };
    }
    qc.setQueryData(key, value);
  }
  ledger.shown = qc.getQueryData(key);
  ledger.updates = qc.getQueryState(key)?.dataUpdateCount ?? 0;
}

/**
 * Starts a mutation's write to `key`, showing `change` at once when the key
 * holds a value. Nothing is written to an empty key, so a mutation never seeds
 * the cache. Call it from `onMutate`, before the request.
 */
export async function beginCacheWrite<T extends object>(
  qc: QueryClient,
  key: QueryKey,
  change?: CacheChange<T>,
): Promise<CacheWrite<T>> {
  // A response that was already on its way must not land on top of the change.
  await qc.cancelQueries({ queryKey: key });
  const hash = hashKey(key);
  const ledger = ledgerFor(qc, hash);
  catchUp(qc, key, ledger);
  const entry =
    change && ledger.confirmed !== undefined
      ? { change: change as CacheChange<object> }
      : null;
  if (entry) {
    ledger.pending.push(entry);
    show(qc, key, ledger);
  }

  // Ended by a session change: the ledger is no longer the key's.
  const ended = () => ledgers.get(qc)?.get(hash) !== ledger;
  /** Takes this write's change out of the pending list; false if it was ended. */
  const withdraw = () => {
    const index = entry ? ledger.pending.indexOf(entry) : -1;
    if (index >= 0) ledger.pending.splice(index, 1);
    return index >= 0;
  };

  return {
    commit(confirmed) {
      if (ended()) return;
      catchUp(qc, key, ledger);
      let value = ledger.confirmed;
      if (value === undefined) return;
      const kept = entry !== null && withdraw();
      if (!kept && !confirmed) return;
      if (kept) value = { ...value, ...entry.change(value) };
      if (confirmed) value = { ...value, ...confirmed(value as T) };
      ledger.confirmed = value;
      show(qc, key, ledger);
    },
    rollback() {
      if (ended()) return;
      catchUp(qc, key, ledger);
      if (withdraw()) show(qc, key, ledger);
    },
  };
}

export function commitWrites(ctx: CacheWrites | undefined) {
  ctx?.writes.forEach((write) => {
    write.commit();
  });
}

export function rollbackWrites(ctx: CacheWrites | undefined) {
  ctx?.writes.forEach((write) => {
    write.rollback();
  });
}

/**
 * Ends every pending write on `qc`. After a session change, a mutation that
 * started before it neither keeps, removes nor confirms anything.
 */
export function endCacheWrites(qc: QueryClient) {
  ledgers.delete(qc);
}
