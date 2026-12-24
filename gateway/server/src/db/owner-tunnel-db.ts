import { and, asc, eq, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { ownerTunnelDevices, ownerTunnelServer } from './schema.js';
import type * as schema from './schema.js';
import { isUniqueViolation } from './errors.js';

/** The node's WireGuard key as stored: the public key, and the private key encrypted. */
export interface StoredTunnelServerKey {
  publicKey: string;
  privateKeyEncrypted: string;
  keyIv: string;
}

/** One of your devices on the owner tunnel. */
export interface OwnerTunnelDevice {
  id: string;
  name: string;
  publicKey: string;
  /** The device's address in the tunnel, such as 10.77.0.2. */
  address: string;
  /** The node's public address that the device's config names. */
  endpointHost: string;
  /** The UDP port that the device's config names. */
  endpointPort: number;
  /** The tunnel's /24 when the device was added, such as `10.77.0`. */
  subnetBase: string;
  createdAt: Date;
  /** When you revoked the device, or null while it may use the tunnel. */
  revokedAt: Date | null;
}

/** What the node stores for a new device. */
export type NewTunnelDevice = Omit<OwnerTunnelDevice, 'id' | 'createdAt' | 'revokedAt'>;

/** Another active device took the tunnel address first. The caller picks another. */
export class TunnelAddressTakenError extends Error {}

export interface OwnerTunnelDb {
  getServerKey(): Promise<StoredTunnelServerKey | null>;
  /** Store the key, unless one is stored already: the first key wins. */
  saveServerKey(key: StoredTunnelServerKey): Promise<void>;
  /** All devices, the oldest first, revoked ones too. */
  listDevices(): Promise<OwnerTunnelDevice[]>;
  /** Throws TunnelAddressTakenError when an active device has the address. */
  addDevice(data: NewTunnelDevice): Promise<OwnerTunnelDevice>;
  /** Revoke an active device. False when no active device has the id. */
  revokeDevice(id: string): Promise<boolean>;
  /** The device that may use this tunnel address now, or null. */
  findActiveByAddress(address: string): Promise<OwnerTunnelDevice | null>;
}

const ACTIVE_ADDRESS_INDEX = 'owner_tunnel_devices_active_address_unique';

/**
 * A device row as the owner tunnel uses it.
 *
 * @complexity O(1)
 */
function toDevice(r: typeof ownerTunnelDevices.$inferSelect): OwnerTunnelDevice {
  return {
    id: r.id,
    name: r.name,
    publicKey: r.publicKey,
    address: r.address,
    endpointHost: r.endpointHost,
    endpointPort: r.endpointPort,
    subnetBase: r.subnetBase,
    createdAt: r.createdAt,
    revokedAt: r.revokedAt,
  };
}

/**
 * Create a Drizzle-backed OwnerTunnelDb.
 * Used by the entry point to give the owner tunnel its tables.
 *
 * @complexity O(1) per query, O(n) for listDevices
 */
export function createOwnerTunnelDb(db: PostgresJsDatabase<typeof schema>): OwnerTunnelDb {
  return {
    async getServerKey() {
      const [row] = await db.select().from(ownerTunnelServer).limit(1);

      return row ? { publicKey: row.publicKey, privateKeyEncrypted: row.privateKeyEncrypted, keyIv: row.keyIv } : null;
    },

    async saveServerKey(key) {
      await db.insert(ownerTunnelServer).values(key).onConflictDoNothing();
    },

    async listDevices() {
      const rows = await db.select().from(ownerTunnelDevices).orderBy(asc(ownerTunnelDevices.createdAt));
      return rows.map(toDevice);
    },

    async addDevice(data) {
      try {
        const [row] = await db.insert(ownerTunnelDevices).values(data).returning();
        return toDevice(row);
      } catch (err) {
        if (isUniqueViolation(err, ACTIVE_ADDRESS_INDEX)) throw new TunnelAddressTakenError();

        throw err;
      }
    },

    async findActiveByAddress(address) {
      const [row] = await db
        .select()
        .from(ownerTunnelDevices)
        .where(and(eq(ownerTunnelDevices.address, address), isNull(ownerTunnelDevices.revokedAt)))
        .limit(1);

      return row ? toDevice(row) : null;
    },

    async revokeDevice(id) {
      const rows = await db
        .update(ownerTunnelDevices)
        .set({ revokedAt: new Date() })
        .where(and(eq(ownerTunnelDevices.id, id), isNull(ownerTunnelDevices.revokedAt)))
        .returning({ id: ownerTunnelDevices.id });

      return rows.length > 0;
    },
  };
}
