import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { nodeIdentity } from './schema.js';
import type { IdentityDb } from '../identity/service.js';
import type * as schema from './schema.js';

/**
 * Create a Drizzle-backed IdentityDb adapter.
 * Translates the IdentityDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into the identity service.
 *
 * @complexity O(1)
 */
export function createIdentityDb(db: PostgresJsDatabase<typeof schema>): IdentityDb {
  return {
    async getIdentity() {
      const rows = await db.select().from(nodeIdentity).limit(1);

      if (rows.length === 0) return null;

      return {
        nickname: rows[0].nickname,
        publicKey: rows[0].publicKey,
        hashDomain: rows[0].hashDomain,
        privateKeyEncrypted: rows[0].privateKeyEncrypted,
        encryptionIv: rows[0].encryptionIv,
        nodeUrl: rows[0].nodeUrl,
        tlsCertPem: rows[0].tlsCertPem,
        tlsKeyEncrypted: rows[0].tlsKeyEncrypted,
        tlsKeyIv: rows[0].tlsKeyIv,
        tlsFingerprint: rows[0].tlsFingerprint,
      };
    },

    async createIdentity(data) {
      await db.insert(nodeIdentity).values(data);
    },

    async updateNickname(nickname: string) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set({ nickname }).where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async updateNodeUrl(nodeUrl: string) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set({ nodeUrl }).where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async updateTlsCert(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set({
          tlsCertPem: data.tlsCertPem,
          tlsKeyEncrypted: data.tlsKeyEncrypted,
          tlsKeyIv: data.tlsKeyIv,
          tlsFingerprint: data.tlsFingerprint,
        }).where(eq(nodeIdentity.id, rows[0].id));
      }
    },
  };
}
