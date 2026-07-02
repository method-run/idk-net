// Shared .idknet Host-header parsing for both proxy directions.

const IDKNET_SUFFIX = '.idknet';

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
