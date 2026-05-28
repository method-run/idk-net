import { CONNECTIVITY_REFRESH_MS } from './connectivity-loop-constants.js';

/**
 * The node's "effective address" — the value peers actually reach the node at,
 * which is what we report to admin-configured webhooks on change.
 */
export interface EffectiveAddress {
  address: string;
  kind: 'duckdns' | 'ip';
}

/**
 * A previous effective-address value as read from persistence.
 * `kind` is loose-typed because the DB column is `text` and could (in a future
 * migration) hold values outside the current narrow union.
 */
export interface StoredEffectiveAddress {
  address: string;
  kind: string;
}

export interface EffectiveAddressInputs {
  duckdnsHostname: string | null;
  duckdnsLastSuccessAt: Date | null;
  detectedIp: string | null;
  /** "Now" — injectable for tests. */
  now: Date;
}

// DuckDNS is considered "working" if its API last succeeded within this window.
// Two ticks of the connectivity loop gives one chance to miss before falling back
// to IP — keeps us from flapping on a single transient failure. Derived from
// the loop cadence so a future tweak to the cadence keeps the window in sync.
const DUCKDNS_FRESH_WINDOW_MS = CONNECTIVITY_REFRESH_MS * 2;

/**
 * Compute the node's effective address from current connectivity state.
 * Prefers a known-working DuckDNS hostname over a raw IP; falls back to IP
 * when DuckDNS isn't configured or hasn't successfully updated recently.
 * Used by the connectivity loop to detect "effective address changed" events.
 *
 * @complexity O(1)
 */
export function computeEffectiveAddress(inputs: EffectiveAddressInputs): EffectiveAddress | null {
  if (inputs.duckdnsHostname && inputs.duckdnsLastSuccessAt) {
    const ageMs = inputs.now.getTime() - inputs.duckdnsLastSuccessAt.getTime();

    if (ageMs <= DUCKDNS_FRESH_WINDOW_MS) {
      return { address: `${inputs.duckdnsHostname}.duckdns.org`, kind: 'duckdns' };
    }
  }

  if (inputs.detectedIp) {
    return { address: inputs.detectedIp, kind: 'ip' };
  }

  return null;
}

/**
 * Whether two effective-address values represent a change worth reporting.
 * Handles null transitions (none→known) and value/kind changes; returns false
 * when both are null or both are the same address+kind.
 *
 * @complexity O(1)
 */
export function isAddressChange(
  previous: StoredEffectiveAddress | null,
  current: EffectiveAddress | null,
): boolean {
  if (!previous && !current) return false;
  if (!previous || !current) return true;

  return previous.address !== current.address || previous.kind !== current.kind;
}
