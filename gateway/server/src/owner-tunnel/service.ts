import { decryptPrivateKey, encryptPrivateKey } from '../crypto/encryption.js';
import { TunnelAddressTakenError, type OwnerTunnelDb, type OwnerTunnelDevice } from '../db/owner-tunnel-db.js';
import {
  deviceConfigText,
  dnsConfigText,
  nextFreeDeviceAddress,
  nodeTunnelAddress,
  serverConfigText,
  WIREGUARD_LISTEN_PORT,
} from './config.js';
import { configChecksum, type TunnelConfigFiles, type TunnelFileStore } from './config-files.js';
import type { TunnelEndpoint } from './endpoint.js';
import { generateWireguardKeyPair, wireguardPublicKey, type WireguardKeyPair } from './keys.js';

// Two devices added at the same moment can pick the same free address. The database
// refuses the second, and the node tries the next free address this many times.
const ADD_DEVICE_ATTEMPTS = 3;

// The wireguard container checks every 2 seconds. A check older than this means it stopped
// applying changes. tunnel.sh's health check uses the same age.
export const APPLIED_MAX_AGE_MS = 10_000;

// The first characters of the node's public key, to tell two keys apart on the admin page.
const FINGERPRINT_LENGTH = 8;

/** Why the node could not add or revoke a device. The admin routes turn each code into an answer. */
export type OwnerTunnelErrorCode = 'no-endpoint' | 'tunnel-full' | 'write-failed';

export class OwnerTunnelError extends Error {
  constructor(readonly code: OwnerTunnelErrorCode) {
    super(code);
  }
}

/** A device as the admin page lists it. The public key stays on the node. */
export interface OwnerTunnelDeviceView {
  id: string;
  name: string;
  address: string;
  createdAt: Date;
  /** True when the device's config names another address, port, or subnet than now. */
  outdated: boolean;
}

/** What the admin page shows about the tunnel. */
export interface OwnerTunnelStatus {
  /** True when the wireguard container has brought up wg0 in the gateway. */
  running: boolean;
  /** True when the wireguard container applied the last config and checked in the last 10 seconds. */
  applying: boolean;
  /** True when the node could not write its last config. The tunnel is then off. */
  writeFailed: boolean;
  /** The UDP port that a device's config names. */
  port: number;
  /** The address a device's config names, or null until Settings give a public address. */
  endpoint: TunnelEndpoint | null;
  nodeAddress: string;
  /** The node's hash, so the admin page can show the names to open: `<hash>.idknet`. */
  hashDomain: string;
  /** The first characters of the node's WireGuard public key. */
  nodeKeyFingerprint: string | null;
  devices: OwnerTunnelDeviceView[];
}

export interface OwnerTunnelService {
  /** Make the node's key on first use, and write the files. Run once at boot. */
  start(): Promise<void>;
  /** The state and the devices. Tries the write again first if the last one failed. */
  status(): Promise<OwnerTunnelStatus>;
  /** Add a device, and give its config text once. Throws OwnerTunnelError. */
  addDevice(name: string): Promise<{ device: OwnerTunnelDeviceView; config: string }>;
  /**
   * Revoke a device, and write the files. False when no active device has the id. Throws
   * OwnerTunnelError('write-failed') when the files could not be written; the tunnel is
   * then off.
   */
  revokeDevice(id: string): Promise<boolean>;
}

export interface OwnerTunnelOptions {
  db: OwnerTunnelDb;
  /** Encrypts the node's WireGuard key at rest, like the node's other keys. */
  encryptionSecret: string;
  /** The files on the shared volumes. */
  files: TunnelFileStore;
  /** The tunnel's /24, such as `10.77.0`. */
  subnetBase: string;
  /** The UDP port that the router forwards to the node (IDK_WG_PORT). */
  publicPort: number;
  ownHashDomain: string;
  /** The node's public address for a device's config, read from Settings at each add. */
  getEndpoint(): Promise<TunnelEndpoint | null>;
  /** True when wg0 exists in the gateway's network namespace. */
  isTunnelUp(): boolean;
  log: { error(message: string): void };
  /** Tests pass their own clock. */
  now?: () => Date;
}

/**
 * The last time each tunnel address was freed: the revoke time of its last device.
 *
 * @complexity O(n) where n is the number of devices
 */
function lastFreedAddresses(devices: OwnerTunnelDevice[]): Map<string, Date> {
  const freed = new Map<string, Date>();

  for (const d of devices) {
    const before = freed.get(d.address);

    if (d.revokedAt && (!before || d.revokedAt > before)) freed.set(d.address, d.revokedAt);
  }

  return freed;
}

/**
 * Create the owner tunnel: your devices reach the node's apps and admin page through a
 * WireGuard tunnel to the node. The gateway keeps the device list and the node's key; the
 * wireguard container applies the files that this service writes. When a write fails, the
 * service takes the tunnel down, so a revoke never stays half done. Used by the entry
 * point and the admin routes (owner-tunnel/routes.ts).
 *
 * @complexity O(n) per change, where n is the number of devices
 */
export function createOwnerTunnelService(options: OwnerTunnelOptions): OwnerTunnelService {
  const { db, encryptionSecret, files, subnetBase, publicPort, ownHashDomain, log } = options;
  const now = options.now ?? (() => new Date());
  const nodeAddress = nodeTunnelAddress(subnetBase);
  // One load or creation of the node's key, shared by every caller, so two first calls
  // can not make two keys.
  let serverKey: Promise<WireguardKeyPair> | null = null;
  // Each write reads the list again. Writes run one at a time, so an older list never
  // lands after a newer one.
  let writeQueue: Promise<void> = Promise.resolve();
  let lastWrite: { checksum: string; at: Date } | null = null;
  let writeFailed = false;

  /**
   * The node's WireGuard key from the database, checked against its public key, or a new
   * one. When two first calls race, the database keeps the first key, and both use it.
   *
   * @complexity O(1)
   */
  async function loadOrCreateServerKey(): Promise<WireguardKeyPair> {
    let stored = await db.getServerKey();

    if (!stored) {
      const fresh = generateWireguardKeyPair();
      const { encrypted, iv } = encryptPrivateKey(Buffer.from(fresh.privateKey, 'utf-8'), encryptionSecret);
      await db.saveServerKey({ publicKey: fresh.publicKey, privateKeyEncrypted: encrypted, keyIv: iv });
      stored = await db.getServerKey();
    }

    if (!stored) throw new Error('The tunnel key was not saved');

    const bytes = decryptPrivateKey({ encrypted: stored.privateKeyEncrypted, iv: stored.keyIv }, encryptionSecret);
    const privateKey = Buffer.from(bytes).toString('utf-8');

    if (wireguardPublicKey(privateKey) !== stored.publicKey) {
      throw new Error('The stored tunnel key does not match its public key');
    }

    return { privateKey, publicKey: stored.publicKey };
  }

  /**
   * The node's key, loaded once. A failed load is tried again at the next call.
   *
   * @complexity O(1)
   */
  function ensureServerKey(): Promise<WireguardKeyPair> {
    serverKey ??= loadOrCreateServerKey().catch((err: unknown) => {
      serverKey = null;
      throw err;
    });
    return serverKey;
  }

  /**
   * Write the files, and remember the checksum of the node's config, so status can tell
   * whether the container applied it.
   *
   * @complexity O(n) where n is the size of the files
   */
  async function writeAndRecord(texts: TunnelConfigFiles): Promise<void> {
    await files.write(texts);
    lastWrite = { checksum: configChecksum(texts.server), at: now() };
  }

  /**
   * Take the tunnel down after a failed write: write a config with no devices, or, when
   * that fails too, remove the files. The container then lets no device in.
   *
   * @complexity O(1)
   */
  async function failClosed(): Promise<void> {
    try {
      const key = await ensureServerKey();
      await writeAndRecord({
        server: serverConfigText({ privateKey: key.privateKey, listenPort: WIREGUARD_LISTEN_PORT, peers: [] }),
        dns: dnsConfigText({ ownHashDomain, nodeAddress }),
      });
    } catch {
      await files.remove().catch((err: Error) => log.error(`could not remove the tunnel config: ${err.message}`));
    }
  }

  /**
   * Write the node's config with the active devices, and the DNS names. On a failure, take
   * the tunnel down and throw OwnerTunnelError('write-failed').
   *
   * @complexity O(n) where n is the number of devices
   */
  function writeConfig(): Promise<void> {
    const next = writeQueue.then(async () => {
      try {
        const key = await ensureServerKey();
        const active = (await db.listDevices()).filter((d) => !d.revokedAt);

        await writeAndRecord({
          server: serverConfigText({
            privateKey: key.privateKey,
            listenPort: WIREGUARD_LISTEN_PORT,
            peers: active.map((d) => ({ publicKey: d.publicKey, address: d.address })),
          }),
          dns: dnsConfigText({ ownHashDomain, nodeAddress }),
        });
        writeFailed = false;
      } catch (err) {
        writeFailed = true;
        log.error(`could not write the tunnel config, so the tunnel is off: ${(err as Error).message}`);
        await failClosed();
        throw new OwnerTunnelError('write-failed');
      }
    });
    // A failed write must not block the writes after it.
    writeQueue = next.catch(() => {});
    return next;
  }

  /**
   * True when the container applied the last config and checked in the last 10 seconds.
   * A new config gets 10 seconds to apply before it counts as not applied.
   *
   * @complexity O(1)
   */
  async function isApplying(): Promise<boolean> {
    const applied = await files.readApplied();
    const time = now().getTime();

    if (!applied || time - applied.checkedAt.getTime() > APPLIED_MAX_AGE_MS) return false;

    if (!lastWrite || applied.checksum === lastWrite.checksum) return true;

    return time - lastWrite.at.getTime() <= APPLIED_MAX_AGE_MS;
  }

  /**
   * Store a new device at the least recently used free address, and try again if another
   * add took it.
   *
   * @complexity O(n) where n is the number of devices
   */
  async function storeDevice(name: string, publicKey: string, endpoint: TunnelEndpoint): Promise<OwnerTunnelDevice> {
    for (let attempt = 1; ; attempt++) {
      const devices = await db.listDevices();
      const inUse = devices.filter((d) => !d.revokedAt).map((d) => d.address);
      const address = nextFreeDeviceAddress(subnetBase, inUse, lastFreedAddresses(devices));

      if (!address) throw new OwnerTunnelError('tunnel-full');

      try {
        return await db.addDevice({
          name,
          publicKey,
          address,
          endpointHost: endpoint.host,
          endpointPort: publicPort,
          subnetBase,
        });
      } catch (err) {
        if (!(err instanceof TunnelAddressTakenError) || attempt >= ADD_DEVICE_ATTEMPTS) throw err;
      }
    }
  }

  /**
   * A device for the admin page, with whether its config is out of date.
   *
   * @complexity O(1)
   */
  function toView(device: OwnerTunnelDevice, endpoint: TunnelEndpoint | null): OwnerTunnelDeviceView {
    const moved =
      device.subnetBase !== subnetBase ||
      device.endpointPort !== publicPort ||
      (endpoint !== null && device.endpointHost !== endpoint.host);

    return {
      id: device.id,
      name: device.name,
      address: device.address,
      createdAt: device.createdAt,
      outdated: moved,
    };
  }

  return {
    async start() {
      await writeConfig();
    },

    async status() {
      if (writeFailed) await writeConfig().catch(() => {});

      const endpoint = await options.getEndpoint();
      const key = await ensureServerKey().catch(() => null);

      return {
        running: options.isTunnelUp(),
        applying: !writeFailed && (await isApplying()),
        writeFailed,
        port: publicPort,
        endpoint,
        nodeAddress,
        hashDomain: ownHashDomain,
        nodeKeyFingerprint: key ? key.publicKey.slice(0, FINGERPRINT_LENGTH) : null,
        // A revoked device leaves the list. The node keeps its row to pick free addresses.
        devices: (await db.listDevices()).filter((d) => !d.revokedAt).map((d) => toView(d, endpoint)),
      };
    },

    async addDevice(name) {
      const endpoint = await options.getEndpoint();

      if (!endpoint) throw new OwnerTunnelError('no-endpoint');

      const key = await ensureServerKey();
      const deviceKey = generateWireguardKeyPair();
      const device = await storeDevice(name, deviceKey.publicKey, endpoint);

      try {
        const config = deviceConfigText({
          privateKey: deviceKey.privateKey,
          address: device.address,
          serverPublicKey: key.publicKey,
          nodeAddress,
          endpointHost: endpoint.host,
          endpointPort: publicPort,
        });
        await writeConfig();
        return { device: toView(device, endpoint), config };
      } catch (err) {
        // The device never gets its key, so revoke the row: it must never connect.
        await db
          .revokeDevice(device.id)
          .catch((rollback: Error) => log.error(`could not revoke the device that failed to add: ${rollback.message}`));
        throw err;
      }
    },

    async revokeDevice(id) {
      const revoked = await db.revokeDevice(id);

      if (revoked) await writeConfig();

      return revoked;
    },
  };
}
