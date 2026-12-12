import { isIPv4 } from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';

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
 * Compute the conventional gateway address (network base + 1) of an IPv4 CIDR.
 * Docker puts the bridge gateway here; published-port traffic can arrive sourced
 * from it under the userland proxy, so it must NOT count as an internal caller.
 * Returns '' for a malformed CIDR.
 *
 * @complexity O(1)
 */
function _cidrGatewayAddress(cidr: string): string {
  const [network, prefixStr] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);

  if (!isIPv4(network) || !Number.isInteger(prefix)) return '';

  const netNum = network.split('.').reduce((acc, octet) => (acc << 8) | parseInt(octet, 10), 0) >>> 0;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  const gateway = (((netNum & mask) >>> 0) + 1) >>> 0;

  return [(gateway >>> 24) & 0xff, (gateway >>> 16) & 0xff, (gateway >>> 8) & 0xff, gateway & 0xff].join('.');
}

/**
 * Check if a request IP is allowed to access internal endpoints.
 * Allows loopback (127.0.0.0/8) and configurable CIDR ranges, but EXCLUDES each
 * range's gateway address — that's where external traffic can be spoofed to under
 * Docker's userland proxy, and it's never a real internal service caller.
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
    if (_ipInCidr(normalizedIp, cidr) && normalizedIp !== _cidrGatewayAddress(cidr)) {
      return true;
    }
  }

  return false;
}

/**
 * Make an onRequest hook that refuses any caller that is not internal (see isInternalCaller).
 * Shared by every group of /internal/* routes, so each group guards the same way.
 *
 * @complexity O(n) per request where n is number of allowed CIDRs
 */
export function requireInternalCaller(allowedCidrs: string[] = []) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isInternalCaller(request.ip, allowedCidrs)) {
      return reply.status(403).send({ error: 'Forbidden — internal endpoint' });
    }
  };
}

// Implementation details exposed for unit testing
export const _test = { ipInCidr: _ipInCidr, cidrGatewayAddress: _cidrGatewayAddress };
