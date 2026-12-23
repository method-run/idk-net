import { networkInterfaces } from 'node:os';
import { primaryEndpoint } from '../crypto/contact-card.js';
import type { IdentityService } from '../identity/service.js';
import { findSubnetClash, parseSubnetBase, TUNNEL_PREFIX_LENGTH } from './config.js';
import { createTunnelFileStore } from './config-files.js';
import { chooseTunnelEndpoint, type TunnelEndpoint } from './endpoint.js';

// The interface that the wireguard container makes in the gateway's network namespace.
const TUNNEL_INTERFACE = 'wg0';
// The defaults in docker-compose.yml.
const DEFAULT_PUBLIC_PORT = 51820;
const DEFAULT_SUBNET_BASE = '10.77.0';
const MAX_PORT = 65535;
// A whole port number, nothing else.
const PORT_TEXT = /^\d+$/;

/** The tunnel settings from docker-compose.yml. */
export interface OwnerTunnelSettings {
  /** The shared volume that the wireguard container reads. */
  configDir: string;
  /** The volume where the wireguard container says what it applied, or null without one. */
  stateDir: string | null;
  /** The tunnel's /24, such as `10.77.0`. */
  subnetBase: string;
  /** The UDP port that the router forwards to the node. */
  publicPort: number;
}

/**
 * Read the tunnel settings. Null, with a warning, when the gateway has no tunnel volume
 * (IDK_WG_CONFIG_DIR), the subnet is not a private /24, the subnet overlaps one of the
 * node's own networks, or the port is not a port. The node works without the tunnel;
 * only your devices can not use it.
 *
 * @complexity O(n) where n is the number of the node's networks
 */
export function readOwnerTunnelSettings(
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void,
  /** The networks of the gateway's own interfaces, as CIDRs. The tunnel must not overlap them. */
  localNetworks: string[] = [],
): OwnerTunnelSettings | null {
  const configDir = env.IDK_WG_CONFIG_DIR?.trim();

  if (!configDir) {
    warn('The owner tunnel is off: set IDK_WG_CONFIG_DIR (see docker-compose.yml).');
    return null;
  }

  const subnetBase = parseSubnetBase(env.IDK_WG_SUBNET_BASE ?? DEFAULT_SUBNET_BASE);

  if (!subnetBase) {
    warn(
      `The owner tunnel is off: IDK_WG_SUBNET_BASE must be three numbers of a private /24, such as ${DEFAULT_SUBNET_BASE}.`,
    );
    return null;
  }

  const clash = findSubnetClash(subnetBase, [...nodeNetworks(env), ...localNetworks]);

  if (clash) {
    warn(
      `The owner tunnel is off: IDK_WG_SUBNET_BASE ${subnetBase}.0/${TUNNEL_PREFIX_LENGTH} overlaps the node's network ${clash}. Pick another private /24 in .env.`,
    );
    return null;
  }

  const portText = env.IDK_WG_PORT?.trim() || String(DEFAULT_PUBLIC_PORT);
  const publicPort = Number(portText);

  if (!PORT_TEXT.test(portText) || publicPort < 1 || publicPort > MAX_PORT) {
    warn(`The owner tunnel is off: IDK_WG_PORT must be a port from 1 to ${MAX_PORT}, such as ${DEFAULT_PUBLIC_PORT}.`);
    return null;
  }

  return { configDir, stateDir: env.IDK_WG_STATE_DIR?.trim() || null, subnetBase, publicPort };
}

/**
 * The node's networks that docker-compose.yml names: INTERNAL_CIDRS (the idknet network)
 * and the apps network around the gateway's address on it.
 *
 * @complexity O(n) where n is the number of CIDRs
 */
function nodeNetworks(env: NodeJS.ProcessEnv): string[] {
  const internal = (env.INTERNAL_CIDRS ?? '').split(',').map((c) => c.trim());
  const apps = env.IDK_APPS_GATEWAY_IP?.trim() ? [`${env.IDK_APPS_GATEWAY_IP.trim()}/24`] : [];

  return [...internal, ...apps].filter(Boolean);
}

/**
 * The IPv4 networks of the gateway's interfaces, such as the gateway-db network, which
 * Docker numbers itself. The tunnel's own wg0 and the loopback do not count.
 *
 * @complexity O(n) where n is the number of network interfaces
 */
export function gatewayNetworks(): string[] {
  return Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    name === TUNNEL_INTERFACE
      ? []
      : (addresses ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.cidr ?? `${a.address}/32`),
  );
}

/**
 * Take the tunnel down when it is off: remove its config from the shared volume, so the
 * wireguard container lets no device in with an old device list.
 *
 * @complexity O(1)
 */
export async function removeTunnelConfig(env: NodeJS.ProcessEnv): Promise<void> {
  const configDir = env.IDK_WG_CONFIG_DIR?.trim();

  if (configDir) await createTunnelFileStore(configDir, null).remove();
}

/**
 * Tell if wg0 is up in the gateway. The wireguard container shares the gateway's network
 * namespace, so the gateway sees the interface once the container brings it up.
 *
 * @complexity O(n) where n is the number of network interfaces
 */
export function isTunnelInterfaceUp(): boolean {
  return TUNNEL_INTERFACE in networkInterfaces();
}

/**
 * Read the node's public address for a device's config from Settings: Duck DNS when on,
 * the contact card's address, or the last detected public IP.
 *
 * @complexity O(1)
 */
export async function readTunnelEndpoint(
  identityService: Pick<IdentityService, 'getIdentity' | 'getConnectivityState'>,
): Promise<TunnelEndpoint | null> {
  const [identity, connectivity] = await Promise.all([
    identityService.getIdentity(),
    identityService.getConnectivityState(),
  ]);

  return chooseTunnelEndpoint({
    duckdnsHostname: connectivity?.duckdns?.hostname ?? null,
    duckdnsLastError: connectivity?.duckdns?.lastError ?? null,
    publicEndpoint: (identity && primaryEndpoint(identity.contactCard)) ?? null,
    detectedIp: connectivity?.lastDetectedIp ?? null,
  });
}
