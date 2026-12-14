import { isIP } from 'node:net';
import { pinnedRequest } from './pinned-fetch.js';

/**
 * Fetch the host LAN IP the sidecar reports (GET <sidecarUrl>/lan-ip → {ip}). The Docker
 * gateway can't see the host LAN itself, so it asks the host-networked sidecar for the
 * address to put in the served cert's SAN — the thing that makes the home LAN a
 * browser-trusted secure context for enrollment. Best-effort: returns null on any error,
 * an unreachable sidecar, or a non-IPv4 response, so boot proceeds with the configured SANs.
 *
 * @complexity O(1) plus one short HTTP round-trip
 */
export async function fetchSidecarLanIp(sidecarUrl: string, timeoutMs = 3000): Promise<string | null> {
  try {
    const res = await pinnedRequest({
      url: new URL('/lan-ip', sidecarUrl),
      method: 'GET',
      headers: {},
      timeoutMs,
    });

    if (res.status !== 200) return null;

    const parsed = JSON.parse(res.body) as { ip?: unknown };

    return typeof parsed.ip === 'string' && isIP(parsed.ip) === 4 ? parsed.ip : null;
  } catch {
    return null;
  }
}

// The private IPv4 ranges a home router hands out (RFC 1918).
const PRIVATE_IPV4 = [/^10\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./];

/**
 * The first private IPv4 address among the certificate names the owner set by hand
 * (`IDK_CERT_EXTRA_SANS`). A node without the LAN sidecar uses it as its LAN address, as
 * `.env.example` suggests. Returns null when there is none.
 *
 * @complexity O(n) in the name count
 */
export function firstPrivateIpv4(names: string[]): string | null {
  return names.find((name) => isIP(name) === 4 && PRIVATE_IPV4.some((range) => range.test(name))) ?? null;
}
