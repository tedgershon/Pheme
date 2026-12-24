"use client";

import { useEffect, useState } from "react";
import { formatCountdown } from "./resolution-stage";

const MAX_TIMEOUT_MS = 2_147_483_647;

export function useResolutionCountdown(
  deadline: string | null | undefined,
  {
    showSeconds = true,
    initialNow,
  }: { showSeconds?: boolean; initialNow?: number } = {},
) {
  const [now, setNow] = useState(() => initialNow ?? Date.now());

  useEffect(() => {
    if (!deadline) return;
    const end = Date.parse(deadline);
    if (Number.isNaN(end)) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const refreshInterval = showSeconds ? 1_000 : MAX_TIMEOUT_MS;
    function tick() {
      const current = Date.now();
      setNow(current);
      if (current < end) {
        timer = setTimeout(tick, Math.min(refreshInterval, end - current));
      }
    }
    tick();
    return () => clearTimeout(timer);
  }, [deadline, showSeconds]);

  return formatCountdown(deadline, now);
}
