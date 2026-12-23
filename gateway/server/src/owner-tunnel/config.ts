// The owner tunnel's files: the node's WireGuard config, the tunnel DNS names, and the
// config that a device scans. Pure text, so the tests read exactly what the apps read.
import { isIP } from 'node:net';
import { isWireguardKey } from './keys.js';

// The port that wg0 listens on inside the gateway. docker-compose.yml publishes
// IDK_WG_PORT on the computer to it, and compose.test.ts checks that.
export const WIREGUARD_LISTEN_PORT = 51820;

// A device sends a packet this often while the tunnel is on, so the home router keeps
// the way back open. 25 seconds is the WireGuard apps' own advice.
export const PERSISTENT_KEEPALIVE_SECONDS = 25;

// The tunnel is one /24: the node is .1, and the devices get .2 to .254.
export const TUNNEL_PREFIX_LENGTH = 24;
const NODE_HOST = 1;
const FIRST_DEVICE_HOST = 2;
const LAST_DEVICE_HOST = 254;

// One number of a dotted IPv4 address.
const OCTET = /^\d{1,3}$/;
const MAX_OCTET = 255;
// A node hash: lower-case letters and digits only, so it can not add a dnsmasq option.
const HASH_DOMAIN = /^[a-z0-9]+$/;
// A host name or an address: nothing that can end a config line or add one.
const ENDPOINT_HOST = /^[A-Za-z0-9.:-]+$/;
const IPV4_BITS = 32;

/** A device's peer entry in the node's config. */
export interface TunnelPeer {
  publicKey: string;
  address: string;
}

/**
 * Read a tunnel subnet setting, such as `10.77.0`: the first three numbers of a private
 * /24. Null for any other value, so a typo turns the tunnel off and does not route a
 * public network into it.
 *
 * @complexity O(1)
 */
export function parseSubnetBase(raw: string | undefined): string | null {
  const parts = raw?.trim().split('.') ?? [];

  if (parts.length !== 3 || !parts.every((p) => OCTET.test(p) && Number(p) <= MAX_OCTET)) return null;

  const [a, b] = parts.map(Number);
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);

  return isPrivate ? parts.map(Number).join('.') : null;
}

/**
 * The node's address in the tunnel: `.1` in the subnet. The tunnel DNS server listens
 * there, and the `.idknet` names point there.
 *
 * @complexity O(1)
 */
export function nodeTunnelAddress(subnetBase: string): string {
  return `${subnetBase}.${NODE_HOST}`;
}

/**
 * The free device address that was used least recently: the lowest address that no device
 * ever had, or else the one whose device was revoked longest ago. A new device then seldom
 * gets the address of a device that you revoked a moment ago. Null when all 253 are taken.
 *
 * @complexity O(n) where n is the number of addresses
 */
export function nextFreeDeviceAddress(
  subnetBase: string,
  inUse: Iterable<string>,
  /** When each address was last freed: the revoke time of its last device. */
  lastFreed: ReadonlyMap<string, Date> = new Map(),
): string | null {
  const taken = new Set(inUse);
  let best: { address: string; freed: number } | null = null;

  for (let host = FIRST_DEVICE_HOST; host <= LAST_DEVICE_HOST; host++) {
    const address = `${subnetBase}.${host}`;

    if (taken.has(address)) continue;

    const freed = lastFreed.get(address)?.getTime() ?? -Infinity;

    if (!best || freed < best.freed) best = { address, freed };
  }

  return best?.address ?? null;
}

/**
 * The first and last address of an IPv4 CIDR, as numbers, or null for anything else.
 *
 * @complexity O(1)
 */
function cidrRange(cidr: string): { first: number; last: number } | null {
  const [address, prefixText] = cidr.trim().split('/');
  const prefix = Number(prefixText ?? IPV4_BITS);

  if (isIP(address) !== 4 || !Number.isInteger(prefix) || prefix < 0 || prefix > IPV4_BITS) return null;

  const value = address.split('.').reduce((n, octet) => n * 256 + Number(octet), 0);
  const size = 2 ** (IPV4_BITS - prefix);
  const first = value - (value % size);

  return { first, last: first + size - 1 };
}

/**
 * The first network that the tunnel's /24 overlaps, or null. A tunnel inside one of the
 * node's own networks would send a device's packets to the wrong place.
 *
 * @complexity O(n) where n is the number of networks
 */
export function findSubnetClash(subnetBase: string, networks: Iterable<string>): string | null {
  const tunnel = cidrRange(`${subnetBase}.0/${TUNNEL_PREFIX_LENGTH}`)!;

  for (const network of networks) {
    const range = cidrRange(network);

    if (range && range.first <= tunnel.last && tunnel.first <= range.last) return network;
  }

  return null;
}

/**
 * The node's WireGuard config, in the format of `wg setconf` and `wg syncconf`: the node's
 * key and port, and one `[Peer]` for each active device. A device may send only from its
 * own address. Holds the node's private key, so the file is written with mode 600.
 * Device names stay out of the file. Used by the owner tunnel each time the list changes.
 *
 * @complexity O(n) where n is the number of devices
 */
export function serverConfigText(options: { privateKey: string; listenPort: number; peers: TunnelPeer[] }): string {
  assertKey(options.privateKey);

  const lines = [
    "# Written by the gateway (owner tunnel). It holds the node's private key: keep it mode 600.",
    '[Interface]',
    `PrivateKey = ${options.privateKey}`,
    `ListenPort = ${options.listenPort}`,
  ];

  for (const peer of options.peers) {
    assertKey(peer.publicKey);
    assertIpv4(peer.address);
    lines.push('', '[Peer]', `PublicKey = ${peer.publicKey}`, `AllowedIPs = ${peer.address}/32`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * The tunnel DNS server's names, as dnsmasq options. Your node's names answer with the
 * node's tunnel address, and other record types with "no record". Another node's
 * `.idknet` name gets "no such name" and is never sent out. `resolver.arpa` gets "no such
 * name" too, so a phone does not move its lookups to an outside encrypted resolver.
 * Every other name goes on to the usual resolver.
 *
 * @complexity O(1)
 */
export function dnsConfigText(options: { ownHashDomain: string; nodeAddress: string }): string {
  if (!HASH_DOMAIN.test(options.ownHashDomain)) throw new Error('The node hash must be lower-case letters and digits');

  assertIpv4(options.nodeAddress);
  const own = `${options.ownHashDomain}.idknet`;

  return [
    '# Written by the gateway (owner tunnel): the names that the tunnel DNS answers itself.',
    `address=/${own}/${options.nodeAddress}`,
    `local=/${own}/`,
    'address=/idknet/',
    'address=/resolver.arpa/',
    '',
  ].join('\n');
}

/**
 * The endpoint as a WireGuard config writes it: `host:port`, with an IPv6 address in
 * brackets.
 *
 * @complexity O(1)
 */
export function formatEndpoint(host: string, port: number): string {
  return isIP(host) === 6 ? `[${host}]:${port}` : `${host}:${port}`;
}

/** What a device's config needs. */
export interface DeviceConfigOptions {
  /** The device's own private key. It is in this text only, and the node does not keep it. */
  privateKey: string;
  /** The device's tunnel address. */
  address: string;
  serverPublicKey: string;
  /** The node's tunnel address: the DNS server, and the only address in the tunnel. */
  nodeAddress: string;
  endpointHost: string;
  endpointPort: number;
}

/**
 * The config that a device's WireGuard app imports, by QR code or as a `.conf` file.
 * Only traffic to the node goes through the tunnel (`AllowedIPs` is the node's address),
 * and the node is the device's DNS server, so `.idknet` names work.
 *
 * @complexity O(1)
 */
export function deviceConfigText(options: DeviceConfigOptions): string {
  assertKey(options.privateKey);
  assertKey(options.serverPublicKey);
  assertIpv4(options.address);
  assertIpv4(options.nodeAddress);

  if (!ENDPOINT_HOST.test(options.endpointHost)) throw new Error('The endpoint must be a name or an address');

  return [
    '[Interface]',
    `PrivateKey = ${options.privateKey}`,
    `Address = ${options.address}/32`,
    `DNS = ${options.nodeAddress}`,
    '',
    '[Peer]',
    `PublicKey = ${options.serverPublicKey}`,
    `Endpoint = ${formatEndpoint(options.endpointHost, options.endpointPort)}`,
    `AllowedIPs = ${options.nodeAddress}/32`,
    `PersistentKeepalive = ${PERSISTENT_KEEPALIVE_SECONDS}`,
    '',
  ].join('\n');
}

/**
 * Refuse a value that is not a WireGuard key, so nothing else can reach a config line.
 *
 * @complexity O(1)
 */
function assertKey(key: string): void {
  if (!isWireguardKey(key)) throw new Error('Not a WireGuard key');
}

/**
 * Refuse a value that is not an IPv4 address, so nothing else can reach a config line.
 *
 * @complexity O(1)
 */
function assertIpv4(address: string): void {
  if (isIP(address) !== 4) throw new Error(`Not an IPv4 address: ${address}`);
}
