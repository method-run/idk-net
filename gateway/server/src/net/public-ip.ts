// Server-side public-IPv4 detection.
//
// Used by the connectivity-check loop to notice when the gateway's external
// IP rotates (residential ISP, mobile tether, etc.) so we can update Duck DNS
// and/or broadcast a fresh contact card to peers.
//
// Strategy: query a small list of public "what's my IP" services in order,
// returning the first IP that two different providers agree on (or the first
// successful response if only one provider responds). Using multiple providers
// limits the damage any single operator can do by lying about our IP.

const DEFAULT_PROVIDERS = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://ifconfig.me/ip',
];

// Network roundtrip should be quick; cap at 5s per provider so a slow one
// doesn't stall the whole detection cycle.
const PER_PROVIDER_TIMEOUT_MS = 5_000;

import { isPrivateOrReservedIp } from './ip-classify.js';

const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export interface PublicIpDetectionOptions {
  /** Override the provider list (mostly for tests). */
  providers?: string[];
  /** AbortSignal to cancel in-flight detection (e.g., on shutdown). */
  signal?: AbortSignal;
}

export interface PublicIpResult {
  ip: string;
  /** URL of the provider that returned the agreed-upon IP. */
  source: string;
  /** Set when a second provider confirmed the same IP. */
  confirmed: boolean;
}

async function fetchIp(provider: string, signal: AbortSignal): Promise<string | null> {
  try {
    const response = await fetch(provider, { signal });

    if (!response.ok) return null;

    const text = (await response.text()).trim();

    if (!IPV4_PATTERN.test(text)) return null;

    // A lying or compromised provider could return a private/reserved address
    // (127.0.0.1, 169.254.169.254, 10.x, …), which we'd otherwise advertise in the
    // contact card or push to Duck DNS. Only accept a genuinely public IP.
    if (isPrivateOrReservedIp(text)) return null;

    return text;
  } catch {
    return null;
  }
}

/**
 * Detect the host's current public IPv4. Tries each provider in order,
 * returns the first IP that two providers agree on (or the first valid
 * response if only one is reachable). Throws if no provider responds with
 * a valid IPv4 address.
 *
 * @complexity O(n) where n is provider count, plus one round-trip each
 */
export async function detectPublicIp(options: PublicIpDetectionOptions = {}): Promise<PublicIpResult> {
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  const seenIps: { ip: string; source: string }[] = [];

  for (const provider of providers) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PER_PROVIDER_TIMEOUT_MS);
    options.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });

    try {
      const ip = await fetchIp(provider, ctrl.signal);

      if (!ip) continue;

      // Confirmation: if any previous provider returned the same IP, we're done.
      const match = seenIps.find((s) => s.ip === ip);

      if (match) {
        return { ip, source: match.source, confirmed: true };
      }

      seenIps.push({ ip, source: provider });
    } finally {
      clearTimeout(timer);
    }
  }

  if (seenIps.length === 0) {
    throw new Error('No public-IP provider returned a valid IPv4 address');
  }

  // Unconfirmed: only one provider responded. Better than nothing, but the caller
  // should know it wasn't cross-checked.
  return { ip: seenIps[0].ip, source: seenIps[0].source, confirmed: false };
}
