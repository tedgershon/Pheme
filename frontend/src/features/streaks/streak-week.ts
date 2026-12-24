import { easternWallClock } from "@/lib/eastern-time";

export interface StreakDay {
  /** One-letter weekday, or "Today". */
  label: string;
  /** Visited: inside the current streak. */
  visited: boolean;
  isToday: boolean;
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

/**
 * The last seven Eastern days, oldest first, ending today. The current streak
 * counts consecutive visits ending today, so its last `current` days are
 * visited.
 */
export function streakWeek(current: number, now = Date.now()): StreakDay[] {
  const today = easternWallClock(now).weekday;
  return Array.from({ length: 7 }, (_, i) => {
    const daysAgo = 6 - i;
    const isToday = daysAgo === 0;
    return {
      label: isToday ? "Today" : DAY_LETTERS[(today - daysAgo + 7) % 7],
      visited: daysAgo < current,
      isToday,
    };
  });
}
