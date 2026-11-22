// services/lan-sidecar/src/lib.mjs
//
// Pure helpers for the LAN sidecar. Split out so the server
// (which binds a listener at top level) can be imported by tests without
// side effects.

import { isIPv4 } from 'node:net';

export const DEFAULT_LAN_CIDRS = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
];

// Private ranges a *host's own* LAN address falls in — loopback excluded, since we want
// the address a phone on the LAN would actually dial (e.g. 192.168.1.50), not 127.0.0.1.
export const LAN_IP_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
];

/**
 * Normalize an incoming source IP. Strips IPv4-mapped IPv6 prefix; converts
 * IPv6 loopback to IPv4 loopback so a single CIDR rule covers both.
 */
export function normalizeIp(ip) {

  if (ip === '::1') return '127.0.0.1';

  if (ip.startsWith('::ffff:')) return ip.slice(7);

  return ip;
}

/**
 * Returns true if `ip` (IPv4 dotted-quad) is inside `cidr` (e.g. "192.168.0.0/16").
 * Returns false for malformed inputs — never throws.
 */
export function ipInCidr(ip, cidr) {

  if (!isIPv4(ip)) return false;

  const [network, prefixStr] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);

  if (!isIPv4(network) || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }

  const ipNum = ip.split('.').reduce((acc, o) => (acc << 8) | parseInt(o, 10), 0) >>> 0;
  const netNum = network.split('.').reduce((acc, o) => (acc << 8) | parseInt(o, 10), 0) >>> 0;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;

  return (ipNum & mask) === (netNum & mask);
}

/**
 * Decide whether a caller's source IP is on one of the configured LAN ranges.
 * Returns the normalized IP alongside the decision so the caller doesn't have
 * to renormalize when signing.
 */
export function isLanCaller(ip, lanCidrs) {
  const normalized = normalizeIp(ip);

  for (const cidr of lanCidrs) {

    if (ipInCidr(normalized, cidr)) return { ok: true, ip: normalized };
  }

  return { ok: false };
}

/**
 * Pick the host's LAN IPv4 from an os.networkInterfaces()-shaped map: the first
 * non-internal IPv4 in a private range (192.168.* preferred — the typical home LAN —
 * when several private addresses exist, e.g. Docker/VPN interfaces). Returns null when
 * there's no private address. Pure: the caller passes the interfaces, so it's testable.
 *
 * The gateway inside Docker cannot see the host LAN, so the host-networked sidecar reports
 * this address, and the gateway puts it in its served certificate.
 */
export function detectLanIp(interfaces, lanCidrs = LAN_IP_CIDRS) {
  const candidates = [];

  for (const addrs of Object.values(interfaces ?? {})) {

    for (const addr of addrs ?? []) {
      // os.networkInterfaces() reports family as 4 (Node 18+) or 'IPv4' (older).
      const isV4 = addr.family === 4 || addr.family === 'IPv4';

      if (!isV4 || addr.internal) continue;

      if (lanCidrs.some((cidr) => ipInCidr(addr.address, cidr))) {
        candidates.push(addr.address);
      }
    }
  }

  return candidates.find((ip) => ip.startsWith('192.168.')) ?? candidates[0] ?? null;
}
