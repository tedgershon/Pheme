"use client";

import { useEffect, useState } from "react";
import { easternDateKey } from "@/lib/eastern-time";

type VisitStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Records today's Eastern date under `pheme:<name>` and returns true, unless
 * that date is already recorded. The day follows America/New_York whatever the
 * browser's time zone, so a new day starts at Eastern midnight. Storage that
 * throws counts as already recorded.
 */
export function recordFirstVisitToday(
  storage: VisitStorage,
  name: string,
  now = Date.now(),
): boolean {
  const key = `pheme:${name}`;
  const today = easternDateKey(now);
  try {
    if (storage.getItem(key) === today) return false;
    storage.setItem(key, today);
    return true;
  } catch {
    return false;
  }
}

/**
 * True on the first load of the current Eastern day for this browser, then
 * false on every later load that day. Each `name` is tracked separately.
 * Starts false, so the server render and the first client render agree.
 */
export function useFirstVisitToday(name: string, enabled = true): boolean {
  const [first, setFirst] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    try {
      if (recordFirstVisitToday(window.localStorage, name)) setFirst(true);
    } catch {
      // storage blocked: treat every load as a repeat visit
    }
  }, [name, enabled]);

  return first;
}
