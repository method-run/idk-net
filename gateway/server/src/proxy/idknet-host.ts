// Shared .idknet Host-header parsing for both proxy directions, and the check for a Host
// that could be an app's public name.

const IDKNET_SUFFIX = '.idknet';

/**
 * The service label reserved for calls between nodes. A door sends its node leaf (ML-DSA-87)
 * only for `node.<hash>.idknet`, so browsers, which ask for other names, never get it.
 */
export const NODE_LABEL = 'node';

/**
 * The `.idknet` name of one service on a node: `<service>.<hash>.idknet`.
 * The one place that builds these names. Used for an app's own address and the node leaf's name.
 *
 * @complexity O(1)
 */
export function serviceHostName(service: string, hashDomain: string): string {
  return `${service}.${hashDomain}${IDKNET_SUFFIX}`;
}

/**
 * The name a node's ML-DSA-87 leaf is for, and the name a friend's node asks for.
 * A separate name keeps the bare `<hash>.idknet` free for browsers and the federation identity.
 *
 * @complexity O(1)
 */
export function nodeLeafName(hashDomain: string): string {
  return serviceHostName(NODE_LABEL, hashDomain);
}

export interface ParsedIdknetHost {
  hashDomain: string;
  /** Present only for a service subdomain (e.g. guestbook.<hash>.idknet), absent for a bare hash. */
  service?: string;
}

/**
 * The host name from a Host header: no port, no trailing dot, in lower case. DNS names
 * are not case-sensitive, so `Social.ABCD1234.idknet.` is the same name as
 * `social.abcd1234.idknet`.
 *
 * @complexity O(n) where n is the length of the Host header
 */
function _normalizeHostName(host: string): string {
  return host.split(':')[0].toLowerCase().replace(/\.$/, '');
}

/**
 * Parse the hash domain (and optional service subdomain) from an .idknet Host header.
 * Handles a bare hash (abcd1234.idknet) and a service subdomain (svc.abcd1234.idknet);
 * strips any :port and a trailing dot, and reads the name in lower case. Returns null for
 * non-.idknet hosts or more than two labels.
 * The single parser for both the outbound proxy (accepts bare or service) and the
 * inbound router (which additionally requires `service` to be present).
 *
 * @complexity O(1)
 */
export function parseIdknetHost(host: string): ParsedIdknetHost | null {
  const hostOnly = _normalizeHostName(host);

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
 * Tell if a Host header names any `.idknet` name, in any case, with or without a port or
 * a trailing dot, and with any number of labels. Wider than parseIdknetHost on purpose:
 * it is a guard, so a name that parseIdknetHost refuses (such as `A.B.<hash>.IDKNET`)
 * still counts. Used by the peer door to keep `.idknet` names out of the `/<service>/`
 * path proxy.
 *
 * @complexity O(n) where n is the length of the Host header
 */
export function isIdknetName(host: string | undefined): boolean {
  if (!host) return false;

  const hostOnly = _normalizeHostName(host);

  return hostOnly === IDKNET_SUFFIX.slice(1) || hostOnly.endsWith(IDKNET_SUFFIX);
}

/**
 * Decide where an owner's `<service>.<own hash>.idknet` request goes: the local
 * upstream for that service, or null. This is the decision only. The listener
 * that acts on it carries no idk-net login, so it must sit on a door that only
 * your own devices can reach (home network or tunnel), never the public door.
 * It returns null for another node's hash (never answer as a friend), the bare
 * apex (that name is the node's own identity), an unknown service, and any host
 * that is not a well-formed `.idknet` name. Used by the admin door's owner routing.
 *
 * @complexity O(1) plus one lookup
 */
export async function resolveOwnerServiceTarget(
  host: string | undefined,
  ownHashDomain: string,
  /** The upstream URL of one of your services that the owner may reach by name, or null. */
  lookupUpstream: (service: string) => Promise<string | null>,
): Promise<{ service: string; upstream: string } | null> {
  if (!host) return null;

  const parsed = parseIdknetHost(host);

  if (!parsed || !parsed.service) return null;

  if (parsed.hashDomain !== ownHashDomain) return null;

  const upstream = await lookupUpstream(parsed.service);

  if (!upstream) return null;

  return { service: parsed.service, upstream };
}

// A public name has at least three labels, such as `social.alice.duckdns.org` or, later,
// `social.example.com`.
const PUBLIC_NAME_MIN_LABELS = 3;

/**
 * The host name from a Host header, when it could be an app's stored public name: lower
 * case, no port, no trailing dot, not an `.idknet` name, not an IP address, and at least
 * three labels. Null for every other Host, so most requests cost no table lookup. Used by
 * the admin door's owner routing and the friends' door's refusal.
 *
 * @complexity O(n) where n is the length of the Host header
 */
export function publicNameCandidate(host: string | undefined): string | null {
  if (!host || isIdknetName(host)) return null;

  const hostOnly = _normalizeHostName(host);
  const labels = hostOnly.split('.');

  if (labels.length < PUBLIC_NAME_MIN_LABELS || labels.some((label) => label === '')) return null;

  // An IPv4 address; an IPv6 address has no dots in this form.
  if (labels.every((label) => /^\d+$/.test(label))) return null;

  return hostOnly;
}
