import { eq, and } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { trustedDevices } from './schema.js';
import type * as schema from './schema.js';

export type DeviceStatus = 'active' | 'revoked';

/** The address a device used on a door, and whether the door sent it Let's Encrypt there. */
export interface DoorUse {
  name: string;
  letsEncrypt: boolean;
}

export type DoorKind = 'admin' | 'public';

export interface TrustedDevice {
  id: string;
  nickname: string;
  publicKeyJwk: string;
  status: DeviceStatus;
  enrolledAt: Date;
  lastSeenAt: Date | null;
  lastSeenIp: string | null;
  /** The fingerprint of the CA this device last said it trusts, or null. */
  caConfirmedFingerprint: string | null;
  /** The address this device last used on the admin door: its app's own address. */
  adminDoor: DoorUse | null;
  /** The address this device last used on the public door: the road screen's. */
  publicDoor: DoorUse | null;
}

export interface TrustedDevicesDb {
  list(): Promise<TrustedDevice[]>;
  /**
   * Find the active device that holds this public key, or null. Device RPC calls
   * this on every signed request. The key alone identifies the device, because one
   * enrollment works from anywhere.
   */
  findActiveByPublicKey(publicKeyJwk: string): Promise<TrustedDevice | null>;
  /** True when the device with this id is still enrolled. The proxy checks it for each device session. */
  isActive(id: string): Promise<boolean>;
  enroll(data: { nickname: string; publicKeyJwk: string }): Promise<TrustedDevice>;
  revoke(id: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  recordSeen(id: string, ip: string): Promise<void>;
  /** Record that this device trusts the CA with this fingerprint. */
  recordCaConfirmed(id: string, fingerprint: string): Promise<void>;
  /** Record the address this device used on a door. */
  recordDoorUse(id: string, door: DoorKind, use: DoorUse): Promise<void>;
}

function toDevice(r: typeof trustedDevices.$inferSelect): TrustedDevice {
  return {
    id: r.id,
    nickname: r.nickname,
    publicKeyJwk: r.publicKeyJwk,
    status: r.status as DeviceStatus,
    enrolledAt: r.enrolledAt,
    lastSeenAt: r.lastSeenAt,
    lastSeenIp: r.lastSeenIp,
    caConfirmedFingerprint: r.caConfirmedFingerprint,
    adminDoor: r.adminDoorName ? { name: r.adminDoorName, letsEncrypt: r.adminDoorLetsEncrypt ?? false } : null,
    publicDoor: r.publicDoorName ? { name: r.publicDoorName, letsEncrypt: r.publicDoorLetsEncrypt ?? false } : null,
  };
}

/**
 * Create a Drizzle-backed TrustedDevicesDb.
 * Used by the entry point to give the device routes their table.
 *
 * @complexity O(1) per query (unique index on public_key_jwk)
 */
export function createTrustedDevicesDb(db: PostgresJsDatabase<typeof schema>): TrustedDevicesDb {
  return {
    async list() {
      const rows = await db.select().from(trustedDevices);
      return rows.map(toDevice);
    },

    async findActiveByPublicKey(publicKeyJwk) {
      const rows = await db
        .select()
        .from(trustedDevices)
        .where(and(eq(trustedDevices.publicKeyJwk, publicKeyJwk), eq(trustedDevices.status, 'active')))
        .limit(1);

      return rows.length === 0 ? null : toDevice(rows[0]);
    },

    async isActive(id) {
      const rows = await db
        .select({ id: trustedDevices.id })
        .from(trustedDevices)
        .where(and(eq(trustedDevices.id, id), eq(trustedDevices.status, 'active')))
        .limit(1);

      return rows.length > 0;
    },

    async enroll(data) {
      const [row] = await db
        .insert(trustedDevices)
        .values({
          nickname: data.nickname,
          publicKeyJwk: data.publicKeyJwk,
          status: 'active',
        })
        .returning();

      return toDevice(row);
    },

    async revoke(id) {
      const rows = await db
        .update(trustedDevices)
        .set({ status: 'revoked' })
        .where(eq(trustedDevices.id, id))
        .returning();
      return rows.length > 0;
    },

    async remove(id) {
      const rows = await db.delete(trustedDevices).where(eq(trustedDevices.id, id)).returning();
      return rows.length > 0;
    },

    async recordSeen(id, ip) {
      await db
        .update(trustedDevices)
        .set({
          lastSeenAt: new Date(),
          lastSeenIp: ip,
        })
        .where(eq(trustedDevices.id, id));
    },

    async recordCaConfirmed(id, fingerprint) {
      await db.update(trustedDevices).set({ caConfirmedFingerprint: fingerprint }).where(eq(trustedDevices.id, id));
    },

    async recordDoorUse(id, door, use) {
      const set =
        door === 'admin'
          ? { adminDoorName: use.name, adminDoorLetsEncrypt: use.letsEncrypt }
          : { publicDoorName: use.name, publicDoorLetsEncrypt: use.letsEncrypt };
      await db.update(trustedDevices).set(set).where(eq(trustedDevices.id, id));
    },
  };
}
