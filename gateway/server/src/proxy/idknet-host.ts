// Shared .idknet Host-header parsing for both proxy directions.

const IDKNET_SUFFIX = '.idknet';

/**
 * The service label reserved for calls between nodes. A door sends its node leaf (ML-DSA-87)
 * only for `node.<hash>.idknet`, so browsers, which ask for other names, never get it.
 */
export const NODE_LABEL = 'node';

/**
 * The name a node's ML-DSA-87 leaf is for, and the name a friend's node asks for.
 * A separate name keeps the bare `<hash>.idknet` free for browsers and the federation identity.
 *
 * @complexity O(1)
 */
export function nodeLeafName(hashDomain: string): string {
  return `${NODE_LABEL}.${hashDomain}${IDKNET_SUFFIX}`;
}

export interface ParsedIdknetHost {
  hashDomain: string;
  /** Present only for a service subdomain (e.g. guestbook.<hash>.idknet), absent for a bare hash. */
  service?: string;
}

/**
 * Parse the hash domain (and optional service subdomain) from an .idknet Host header.
 * Handles a bare hash (abcd1234.idknet) and a service subdomain (svc.abcd1234.idknet);
 * strips any :port. Returns null for non-.idknet hosts or more than two labels.
 * The single parser for both the outbound proxy (accepts bare or service) and the
 * inbound router (which additionally requires `service` to be present).
 *
 * @complexity O(1)
 */
export function parseIdknetHost(host: string): ParsedIdknetHost | null {
  const hostOnly = host.split(':')[0];

  if (!hostOnly.endsWith(IDKNET_SUFFIX)) return null;

  const withoutSuffix = hostOnly.slice(0, -IDKNET_SUFFIX.length);
  const parts = withoutSuffix.split('.');

  if (parts.length === 1) {
    return { hashDomain: parts[0] };
  }

  if (parts.length === 2) {
    return { hashDomain: parts[1], service: parts[0] };
  }

  return null;
}

/**
 * Decide where an owner's `<service>.<own hash>.idknet` request goes: the local
 * upstream for that service, or null. This is the decision only. The listener
 * that acts on it carries no idk-net login, so it must sit on a door that only
 * your own devices can reach (home network or tunnel), never the public door.
 * It returns null for another node's hash (never answer as a friend), the bare
 * apex (that name is the node's own identity), an unknown service, and any host
 * that is not a well-formed `.idknet` name.
 *
 * @complexity O(1)
 */
export function resolveOwnerServiceTarget(
  host: string | undefined,
  ownHashDomain: string,
  serviceMap: Record<string, string>,
): { service: string; upstream: string } | null {
  if (!host) return null;

  const parsed = parseIdknetHost(host);

  if (!parsed || !parsed.service) return null;

  if (parsed.hashDomain !== ownHashDomain) return null;

  const upstream = serviceMap[parsed.service];

  if (!upstream) return null;

  return { service: parsed.service, upstream };
}
