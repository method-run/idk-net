// Address classification building blocks shared by SSRF policies.
//
// Different call sites need DIFFERENT policies — a peer's advertised endpoint must
// be publicly routable (block private/reserved), while an admin's webhook may point
// at a LAN device (allow RFC1918). So this module exposes granular predicates and
// each policy composes the ones it wants, rather than one do-everything function.
//
// Critically, these are IPv6-aware: url.hostname yields bracketed IPv6 literals
// (e.g. "[::1]", "[::ffff:a9fe:a9fe]"), which an IPv4-only regex silently lets
// through — that was a real SSRF gap. See review synthesis A5/B4.

import { isIP } from 'node:net';

/**
 * Strip the surrounding brackets WHATWG puts on IPv6 literals in url.hostname.
 *
 * @complexity O(1)
 */
export function stripIpBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function ipv4ToBytes(addr: string): number[] | null {
  if (isIP(addr) !== 4) return null;
  return addr.split('.').map((o) => parseInt(o, 10));
}

/**
 * Parse an IPv6 address (including :: compression and embedded IPv4 like
 * ::ffff:1.2.3.4) into 16 bytes, or null if unparseable.
 *
 * @complexity O(1) — fixed 8 groups
 */
export function ipv6ToBytes(addr: string): number[] | null {
  if (isIP(addr) !== 6) return null;

  let s = addr;
  // Convert a trailing embedded IPv4 into two hex groups.
  const v4 = s.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);

  if (v4) {
    const p = v4[1].split('.').map(Number);

    if (p.some((n) => n > 255)) return null;

    s = s.slice(0, -v4[1].length) + `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }

  const halves = s.split('::');

  if (halves.length > 2) return null;

  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups =
    halves.length === 2 ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;

  if (groups.length !== 8) return null;

  const bytes: number[] = [];

  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;

    const v = parseInt(g, 16);
    bytes.push((v >> 8) & 0xff, v & 0xff);
  }

  return bytes;
}

function ipv4BytesArePrivateOrReserved(b: number[]): boolean {
  const [a, second] = b;

  if (a === 127) return true; // loopback 127/8
  if (a === 10) return true; // RFC1918 10/8
  if (a === 172 && second >= 16 && second <= 31) return true; // RFC1918 172.16/12
  if (a === 192 && second === 168) return true; // RFC1918 192.168/16
  if (a === 169 && second === 254) return true; // link-local 169.254/16 (incl. metadata)
  if (a === 100 && second >= 64 && second <= 127) return true; // CGNAT 100.64/10
  if (a === 0) return true; // "this network" 0/8

  return false;
}

/**
 * True if a hostname is an IP literal in a private, loopback, link-local, CGNAT,
 * unique-local, or unspecified range (IPv4 or IPv6, including IPv4-mapped IPv6).
 * Returns false for public IPs and for non-IP hostnames (resolve those separately).
 * The "block everything non-public" predicate a peer-endpoint SSRF check wants.
 *
 * @complexity O(1)
 */
export function isPrivateOrReservedIp(hostname: string): boolean {
  const host = stripIpBrackets(hostname);
  const kind = isIP(host);

  if (kind === 4) {
    return ipv4BytesArePrivateOrReserved(ipv4ToBytes(host)!);
  }

  if (kind === 6) {
    const bytes = ipv6ToBytes(host);

    if (!bytes) return true; // unparseable v6 → treat as unsafe

    // Addresses embedding an IPv4 — classify by that IPv4:
    //   ::ffff:a.b.c.d  IPv4-mapped
    //   ::a.b.c.d       IPv4-compatible (deprecated) — first 12 bytes zero; this
    //                   also subsumes :: (→ 0.0.0.0) and ::1 (→ 0.0.0.1), both of
    //                   which ipv4BytesArePrivateOrReserved flags via 0/8.
    const isMapped = bytes.slice(0, 10).every((x) => x === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
    const isCompat = bytes.slice(0, 12).every((x) => x === 0);

    if (isMapped || isCompat) return ipv4BytesArePrivateOrReserved(bytes.slice(12));

    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true; // fec0::/10 site-local (deprecated)
    if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique-local

    return false; // public IPv6
  }

  return false; // not an IP literal
}

function ipv4BytesAreLoopbackLinkLocalOrUnspecified(b: number[]): boolean {
  const [a, second] = b;

  if (a === 127) return true; // loopback 127/8
  if (a === 169 && second === 254) return true; // link-local 169.254/16 (incl. cloud metadata)
  if (a === 0) return true; // unspecified / "this network" 0/8

  return false;
}

/**
 * True if a hostname is an IP literal that is loopback, link-local (incl. cloud
 * metadata at 169.254.169.254 and fe80::/10), or unspecified — in any IPv4, IPv6,
 * or IPv4-mapped form. This is the "never a legitimate target even on a LAN" set:
 * unlike isPrivateOrReservedIp it deliberately does NOT flag RFC1918 or IPv6 ULA,
 * so a policy that intentionally allows LAN devices (the webhook validator) can
 * still block cloud-metadata SSRF over IPv6 instead of relying on an IPv4-only
 * regex that a bracketed IPv6 literal would slip past.
 *
 * @complexity O(1)
 */
export function isLoopbackLinkLocalOrUnspecified(hostname: string): boolean {
  const host = stripIpBrackets(hostname);
  const kind = isIP(host);

  if (kind === 4) {
    return ipv4BytesAreLoopbackLinkLocalOrUnspecified(ipv4ToBytes(host)!);
  }

  if (kind === 6) {
    const bytes = ipv6ToBytes(host);

    if (!bytes) return true; // unparseable v6 → treat as unsafe

    const isMapped = bytes.slice(0, 10).every((x) => x === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
    const isCompat = bytes.slice(0, 12).every((x) => x === 0);

    if (isMapped || isCompat) return ipv4BytesAreLoopbackLinkLocalOrUnspecified(bytes.slice(12));

    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local

    return false;
  }

  return false; // not an IP literal
}
