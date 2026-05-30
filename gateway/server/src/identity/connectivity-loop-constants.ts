// Five-minute cadence balances responsiveness to IP changes against being
// polite to Duck DNS and public-IP providers (all rate-limit aggressive callers).
// Lives in its own file so effective-address (which derives its DuckDNS freshness
// window from this) can depend on it without pulling in the loop module.
export const CONNECTIVITY_REFRESH_MS = 5 * 60 * 1000;
