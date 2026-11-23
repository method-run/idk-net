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
