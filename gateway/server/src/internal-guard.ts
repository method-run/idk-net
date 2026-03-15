import { isIPv4 } from 'node:net';

/**
 * Check if an IP address falls within a CIDR range.
 * Used by the internal endpoint guard to allow Docker-network callers.
 *
 * @complexity O(1)
 */
function _ipInCidr(ip: string, cidr: string): boolean {
  const [network, prefixStr] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);

  if (!isIPv4(ip) || !isIPv4(network)) return false;

  const ipNum = ip.split('.').reduce((acc, octet) => (acc << 8) | parseInt(octet, 10), 0) >>> 0;
  const netNum = network.split('.').reduce((acc, octet) => (acc << 8) | parseInt(octet, 10), 0) >>> 0;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;

  return (ipNum & mask) === (netNum & mask);
}

/**
 * Check if a request IP is allowed to access internal endpoints.
 * Allows loopback (127.0.0.0/8) and configurable CIDR ranges.
 * Used as a guard on /internal/* routes.
 *
 * @complexity O(n) where n is number of allowed CIDRs
 */
export function isInternalCaller(ip: string, allowedCidrs: string[] = []): boolean {
  // Handle IPv6 loopback
  if (ip === '::1') return true;

  // Strip IPv4-mapped IPv6 prefix (e.g., "::ffff:127.0.0.1" -> "127.0.0.1")
  const normalizedIp = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  if (_ipInCidr(normalizedIp, '127.0.0.0/8')) return true;

  for (const cidr of allowedCidrs) {
    if (_ipInCidr(normalizedIp, cidr)) return true;
  }

  return false;
}

// Implementation details exposed for unit testing
export const _test = { ipInCidr: _ipInCidr };
