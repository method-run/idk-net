import { isIP } from 'node:net';
import { isPrivateOrReservedIp, stripIpBrackets } from '../net/ip-classify.js';

/** Where a device's tunnel goes, which setting gave it, and what the owner should know. */
export interface TunnelEndpoint {
  host: string;
  source: 'duckdns' | 'public-endpoint' | 'detected-ip';
  /** `duckdns-failing`: Duck DNS is on, but its last update failed, so the node may not use it. */
  warning: 'duckdns-failing' | null;
}

/** The settings that can name the node's public address. */
export interface EndpointInputs {
  /** Your Duck DNS name, without `.duckdns.org`, when you turned Duck DNS on. */
  duckdnsHostname: string | null;
  /** The error of the last Duck DNS update, or null when it worked. */
  duckdnsLastError: string | null;
  /** The address in your contact card, such as `https://203.0.113.7:8443`. */
  publicEndpoint: string | null;
  /** The public IP from the last connectivity check. */
  detectedIp: string | null;
}

// Names that only this computer or the home network knows. A phone on the road can not
// use them, so they never become a tunnel endpoint.
const LOCAL_NAME_SUFFIXES = ['localhost', '.local', '.internal', '.lan', '.home.arpa', '.idknet'];

/**
 * Tell if a name or address can be reached from the internet: not a private, loopback,
 * or link-local address, and not a home-network name.
 *
 * @complexity O(1)
 */
function _isPublicHost(host: string): boolean {
  const bare = stripIpBrackets(host).toLowerCase();

  if (isIP(bare)) return !isPrivateOrReservedIp(bare);

  return bare.includes('.') && !LOCAL_NAME_SUFFIXES.some((suffix) => bare === suffix || bare.endsWith(suffix));
}

/**
 * The host that a device's tunnel config names as its endpoint. Your Duck DNS name comes
 * first when you turned Duck DNS on and its last update worked, because the WireGuard
 * apps look the name up each time the tunnel starts, so a new home IP does not break it.
 * Then the address in your contact card (the Public Endpoint in Settings), then the
 * public IP from the last connectivity check. A failing Duck DNS name is the last choice,
 * with a warning. Null when none is a public address.
 *
 * @complexity O(1)
 */
export function chooseTunnelEndpoint(inputs: EndpointInputs): TunnelEndpoint | null {
  const duckdnsHost = inputs.duckdnsHostname ? `${inputs.duckdnsHostname}.duckdns.org` : null;
  const duckdnsFailing = duckdnsHost !== null && inputs.duckdnsLastError !== null;
  const warning = duckdnsFailing ? 'duckdns-failing' : null;

  if (duckdnsHost && !duckdnsFailing) return { host: duckdnsHost, source: 'duckdns', warning: null };

  const cardHost = hostOf(inputs.publicEndpoint);

  if (cardHost && _isPublicHost(cardHost)) {
    return { host: stripIpBrackets(cardHost), source: 'public-endpoint', warning };
  }

  if (inputs.detectedIp && _isPublicHost(inputs.detectedIp)) {
    return { host: inputs.detectedIp, source: 'detected-ip', warning };
  }

  return duckdnsHost ? { host: duckdnsHost, source: 'duckdns', warning } : null;
}

/**
 * The host part of a URL, or null when the value is not a URL.
 *
 * @complexity O(1)
 */
function hostOf(url: string | null): string | null {
  if (!url) return null;

  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

// Implementation details exposed for unit testing
export const _test = { isPublicHost: _isPublicHost };
