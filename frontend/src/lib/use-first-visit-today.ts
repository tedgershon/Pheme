"use client";

import { useEffect, useState } from "react";
import { easternDateKey } from "@/lib/streak";

/**
 * True on the first load of the current Eastern day for this browser, then
 * false on every later load that day. Each `name` is tracked separately.
 * Starts false, so the server render and the first client render agree.
 */
export function useFirstVisitToday(name: string, enabled = true): boolean {
  const [first, setFirst] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const key = `pheme:${name}`;
    const today = easternDateKey();
    try {
      if (window.localStorage.getItem(key) === today) return;
      window.localStorage.setItem(key, today);
      setFirst(true);
    } catch {
      // storage blocked: treat every load as a repeat visit
    }
  }, [name, enabled]);

  return first;
}
