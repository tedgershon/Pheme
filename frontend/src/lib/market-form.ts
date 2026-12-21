import {
  MAX_CLOSE_AT_YEARS,
  MAX_MARKET_CRITERIA_LENGTH,
  MAX_MARKET_DESCRIPTION_LENGTH,
  MAX_MARKET_LINK_LENGTH,
  MAX_MARKET_OFFICIAL_SOURCE_LENGTH,
  MAX_MARKET_RESOLUTION_LENGTH,
  MAX_MARKET_TITLE_LENGTH,
  MIN_CLOSE_AT_HOURS,
} from "./constants";
import {
  formatInstantInZone,
  formatUtcOffset,
  zonedInstants,
} from "./datetime";

const URL_REGEX = /^https?:\/\/[^\s/$.?#].[^\s]*$/;
// A leading "name:" is a scheme unless digits follow, as in a "host:8080" port.
const SCHEME_PREFIX = /^[A-Za-z][A-Za-z0-9+.-]*:(?!\d)/;

/** Trim a market link and add https:// when it has no scheme; mirrors the backend. */
export function normalizeMarketLink(raw: string): string {
  const link = raw.trim();
  if (!link || SCHEME_PREFIX.test(link)) return link;
  return `https://${link}`;
}
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * The same UTC month, day and time `years` later (the anniversary). February 29
 * has no anniversary in a non-leap year, so it falls back to February 28.
 * Mirrors `add_calendar_years` in `backend/schemas/market.py`.
 */
export function addCalendarYears(moment: Date, years: number): Date {
  const result = new Date(moment.getTime());
  result.setUTCFullYear(moment.getUTCFullYear() + years);
  if (result.getUTCMonth() !== moment.getUTCMonth()) {
    // Feb 29 rolled over into March; use Feb 28 instead.
    result.setTime(moment.getTime());
    result.setUTCFullYear(moment.getUTCFullYear() + years, 1, 28);
  }
  return result;
}

/** Form fields that have an inline error slot on the create-market page. */
const FORM_FIELDS = new Set([
  "title",
  "description",
  "close_at",
  "close_timezone",
  "resolution_criteria",
  "categories",
  "official_source",
  "yes_criteria",
  "no_criteria",
  "ambiguity_criteria",
  "link",
]);

export type FieldErrors = Record<string, string>;

/**
 * The picker bounds for close_at, as wall-clock strings in `timeZone`.
 * The backend window is absolute (now + 1h .. two calendar years), so it is computed
 * on the instant and only then rendered in the selected zone; this stays
 * correct across DST changes. The minimum rounds up to the next whole minute
 * so the first enabled minute is never earlier than now + 1h; the maximum
 * rounds down so the last one is never later than the limit.
 */
export function closeAtPickerBounds(now: Date, timeZone: string) {
  const earliest = now.getTime() + MIN_CLOSE_AT_HOURS * HOUR_MS;
  return {
    min: formatInstantInZone(
      new Date(Math.ceil(earliest / MINUTE_MS) * MINUTE_MS),
      timeZone,
    ),
    max: formatInstantInZone(
      addCalendarYears(now, MAX_CLOSE_AT_YEARS),
      timeZone,
    ),
  };
}

export function resolveCloseAt(closeAt: string, timeZone: string, now: Date) {
  if (!closeAt) return { error: "Close date is required." };
  const matches = zonedInstants(closeAt, timeZone);
  if (!matches) return { error: "Close date and timezone are invalid." };
  const [first, second] = matches;
  if (!first) {
    return {
      error: `This time does not exist in ${timeZone} because clocks skip forward. Choose a different time.`,
    };
  }

  const minimum = now.getTime() + MIN_CLOSE_AT_HOURS * HOUR_MS;
  const instant = matches.find((date) => date.getTime() >= minimum);
  if (!instant) {
    return {
      error: `Close date must be at least ${MIN_CLOSE_AT_HOURS} hour from now.`,
    };
  }
  if (instant > addCalendarYears(now, MAX_CLOSE_AT_YEARS)) {
    return {
      error: `Close date must be no more than ${MAX_CLOSE_AT_YEARS} years from now.`,
    };
  }

  const utc = instant.toISOString().slice(0, 16).replace("T", " ");
  const local = instant.toLocaleString("en-US", {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const offset = formatUtcOffset(instant, timeZone);
  const occurrence = instant === first ? "first" : "second";
  const note = second
    ? ` This time occurs twice (${formatUtcOffset(first, timeZone)}, then ${formatUtcOffset(second, timeZone)}). Using the ${occurrence} occurrence.`
    : "";
  return {
    instant,
    preview: `Closes ${local} (${offset}), which is ${utc} UTC.${note}`,
  };
}

/** Pydantic prefixes validator messages with "Value error, "; users should not see it. */
function cleanMessage(message: string): string {
  return message.replace(/^Value error,\s*/, "");
}

/**
 * Split backend field errors into per-input messages and messages for fields
 * the form has no input for (shown at form level so none are silently lost).
 * When one field has several errors, the first is shown.
 */
export function mapFieldErrors(
  fieldErrors: { field: string; message: string }[],
): { byField: FieldErrors; unmapped: string[] } {
  const byField: FieldErrors = {};
  const unmapped: string[] = [];
  for (const { field, message } of fieldErrors) {
    const key = field.replace(/^body\./, "");
    const text = cleanMessage(message);
    if (FORM_FIELDS.has(key)) {
      byField[key] ??= text;
    } else {
      unmapped.push(text);
    }
  }
  return { byField, unmapped };
}

export interface MarketFormValues {
  title: string;
  description: string;
  closeAt: string;
  closeTimezone: string;
  resolutionCriteria: string;
  officialSource: string;
  yesCriteria: string;
  noCriteria: string;
  ambiguityCriteria: string;
  link: string;
}

function requiredText(
  errors: FieldErrors,
  key: string,
  label: string,
  value: string,
  max: number,
) {
  const trimmed = value.trim();
  if (!trimmed) errors[key] = `${label} is required.`;
  else if (trimmed.length > max) {
    errors[key] = `${label} must be ${max} characters or fewer.`;
  }
}

/** Client-side pre-check mirroring the backend validators; reports every invalid field. */
export function validateMarketForm(
  values: MarketFormValues,
  now: Date,
  previewedCloseAt?: Date | null,
): FieldErrors {
  const errors: FieldErrors = {};

  requiredText(errors, "title", "Title", values.title, MAX_MARKET_TITLE_LENGTH);
  requiredText(
    errors,
    "description",
    "Description",
    values.description,
    MAX_MARKET_DESCRIPTION_LENGTH,
  );
  requiredText(
    errors,
    "resolution_criteria",
    "Resolution criteria",
    values.resolutionCriteria,
    MAX_MARKET_RESOLUTION_LENGTH,
  );
  requiredText(
    errors,
    "official_source",
    "Official source",
    values.officialSource,
    MAX_MARKET_OFFICIAL_SOURCE_LENGTH,
  );

  const close = resolveCloseAt(values.closeAt, values.closeTimezone, now);
  if (close.error) {
    errors.close_at = close.error;
  } else if (
    previewedCloseAt !== undefined &&
    close.instant?.getTime() !== previewedCloseAt?.getTime()
  ) {
    errors.close_at =
      "The close time shown has changed. Check it and submit again.";
  }

  const link = normalizeMarketLink(values.link);
  if (link.length > MAX_MARKET_LINK_LENGTH) {
    errors.link = `Link must be ${MAX_MARKET_LINK_LENGTH} characters or fewer.`;
  } else if (link && !URL_REGEX.test(link)) {
    errors.link = "Invalid URL. Must start with http:// or https://";
  }

  requiredText(
    errors,
    "yes_criteria",
    "Yes criteria",
    values.yesCriteria,
    MAX_MARKET_CRITERIA_LENGTH,
  );
  requiredText(
    errors,
    "no_criteria",
    "No criteria",
    values.noCriteria,
    MAX_MARKET_CRITERIA_LENGTH,
  );
  requiredText(
    errors,
    "ambiguity_criteria",
    "Ambiguity criteria",
    values.ambiguityCriteria,
    MAX_MARKET_CRITERIA_LENGTH,
  );

  return errors;
}
