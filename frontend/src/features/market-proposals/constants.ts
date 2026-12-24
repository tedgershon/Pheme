export const TIME_ZONE_OPTIONS = [
  { value: "America/New_York", label: "Eastern (EST/EDT)" },
  { value: "America/Chicago", label: "Central (CST/CDT)" },
  { value: "America/Denver", label: "Mountain (MST/MDT)" },
  { value: "America/Los_Angeles", label: "Pacific (PST/PDT)" },
  { value: "America/Phoenix", label: "Arizona (MST)" },
  { value: "Pacific/Honolulu", label: "Hawaii (HST)" },
  { value: "UTC", label: "UTC" },
];

// Mirrored by backend/schemas/market.py; backend/tests/test_market_limit_parity.py checks each value.
export const MAX_MARKET_TITLE_LENGTH = 120;
export const MAX_MARKET_DESCRIPTION_LENGTH = 800;
export const MAX_MARKET_RESOLUTION_LENGTH = 800;
export const MAX_MARKET_OFFICIAL_SOURCE_LENGTH = 200;
export const MAX_MARKET_CRITERIA_LENGTH = 400;
export const MAX_MARKET_LINK_LENGTH = 500;
export const MIN_CLOSE_AT_HOURS = 1;
export const MAX_CLOSE_AT_YEARS = 2;
export const MAX_MARKET_REVIEW_NOTES_LENGTH = 1000;
