import type { FastifyInstance, FastifyRequest } from 'fastify';

/** One of your devices on the owner tunnel, as a request names it. */
export interface TunnelDevice {
  id: string;
}

/** Where a connection came from: the tunnel or not, and the active device if there is one. */
export interface TunnelCaller {
  /** True when the connection came in on the tunnel, also from an address with no active device. */
  onTunnel: boolean;
  device: TunnelDevice | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The active tunnel device that sent this request, or null. Set on the admin door only. */
    tunnelDevice?: TunnelDevice | null;
    /** True when this request came in on the tunnel. Set on the admin door only. */
    onTunnel?: boolean;
  }
}

/** The two ends of a connection, as Node's socket gives them. */
export interface SocketAddresses {
  remoteAddress?: string;
  localAddress?: string;
}

/** Says whether a connection came in on the tunnel, and from which active device. */
export type IdentifyTunnelDevice = (socket: SocketAddresses) => Promise<TunnelCaller>;

// Node gives an IPv4 address in IPv6 form on a dual-stack socket.
const IPV4_MAPPED_PREFIX = '::ffff:';
// While the database is down, every request on the tunnel fails its lookup. One line a
// minute is enough to say so.
const WARN_INTERVAL_MS = 60_000;
const NOT_ON_TUNNEL: TunnelCaller = { onTunnel: false, device: null };

/**
 * The address without the IPv6 prefix that Node puts on an IPv4 address.
 *
 * @complexity O(1)
 */
function withoutIpv4MappedPrefix(address: string | undefined): string | null {
  if (!address) return null;

  return address.startsWith(IPV4_MAPPED_PREFIX) ? address.slice(IPV4_MAPPED_PREFIX.length) : address;
}

/**
 * Make the check that names the tunnel device behind a connection, from the socket only.
 * Any failure names no device. Used by the admin door, so a password sign-in made through
 * the tunnel works only through that device's tunnel.
 *
 * @complexity O(1) plus one database read
 */
// Why the socket is enough: WireGuard drops a packet whose source address does not match
// its key, and the tunnel's firewall drops any packet to the node's tunnel address that
// does not come in on the tunnel. So a connection to the node's tunnel address from a
// device's tunnel address comes from that device.
export function createTunnelDeviceIdentifier(options: {
  /** The node's address in the tunnel, such as 10.77.0.1. */
  nodeAddress: string;
  /** The tunnel's /24, such as `10.77.0`. */
  subnetBase: string;
  findActiveByAddress(address: string): Promise<TunnelDevice | null>;
  /** Says why a lookup failed, at most once a minute. A failed lookup names no device. */
  warn?: (message: string) => void;
  /** Tests pass their own clock. */
  now?: () => number;
}): IdentifyTunnelDevice {
  const { nodeAddress, subnetBase, findActiveByAddress, warn, now = Date.now } = options;
  const subnetPrefix = `${subnetBase}.`;
  let lastWarnAt = -Infinity;

  return async (socket) => {
    const local = withoutIpv4MappedPrefix(socket.localAddress);
    const remote = withoutIpv4MappedPrefix(socket.remoteAddress);

    if (local !== nodeAddress || !remote || remote === nodeAddress || !remote.startsWith(subnetPrefix)) {
      return NOT_ON_TUNNEL;
    }

    try {
      const device = await findActiveByAddress(remote);
      return { onTunnel: true, device: device ? { id: device.id } : null };
    } catch (err) {
      if (now() - lastWarnAt >= WARN_INTERVAL_MS) {
        lastWarnAt = now();
        warn?.(`could not look up the tunnel device at ${remote}: ${(err as Error).message}`);
      }

      return { onTunnel: true, device: null };
    }
  };
}

/**
 * Name the tunnel device behind each request, before any route runs. It reads the socket,
 * never a header, so a caller can not claim to be a device. Used by the admin door only.
 * Never register it on the friends' door.
 *
 * @complexity O(1) plus one database read for a call on the tunnel
 */
export function registerTunnelDeviceHook(
  app: FastifyInstance,
  identify: (request: FastifyRequest) => Promise<TunnelCaller>,
): void {
  app.decorateRequest('tunnelDevice', null);
  app.decorateRequest('onTunnel', false);
  app.addHook('onRequest', async (request) => {
    const caller = await identify(request);
    request.tunnelDevice = caller.device;
    request.onTunnel = caller.onTunnel;
  });
}
