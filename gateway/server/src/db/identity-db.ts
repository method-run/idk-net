import { eq, and, isNotNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { nodeIdentity, nodeCas } from './schema.js';
import type { IdentityDb, StoredCa, TrustMode } from '../identity/service.js';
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
        duckdnsHostname: rows[0].duckdnsHostname,
        duckdnsTokenEncrypted: rows[0].duckdnsTokenEncrypted,
        duckdnsTokenIv: rows[0].duckdnsTokenIv,
        duckdnsLastCheckedAt: rows[0].duckdnsLastCheckedAt,
        duckdnsLastSuccessAt: rows[0].duckdnsLastSuccessAt,
        duckdnsLastError: rows[0].duckdnsLastError,
        duckdnsAdminHostname: rows[0].duckdnsAdminHostname,
        duckdnsAdminIp: rows[0].duckdnsAdminIp,
        duckdnsAdminLastSuccessAt: rows[0].duckdnsAdminLastSuccessAt,
        duckdnsAdminLastError: rows[0].duckdnsAdminLastError,
        connectivityLastCheckedAt: rows[0].connectivityLastCheckedAt,
        connectivityLastDetectedIp: rows[0].connectivityLastDetectedIp,
        webhookUrlEncrypted: rows[0].webhookUrlEncrypted,
        webhookUrlIv: rows[0].webhookUrlIv,
        webhookLastFiredAt: rows[0].webhookLastFiredAt,
        webhookLastError: rows[0].webhookLastError,
        webhookLastAddress: rows[0].webhookLastAddress,
        webhookLastKind: rows[0].webhookLastKind,
        trustMode: rows[0].trustMode as TrustMode,
        letsencryptCertPem: rows[0].letsencryptCertPem,
        letsencryptKeyEncrypted: rows[0].letsencryptKeyEncrypted,
        letsencryptKeyIv: rows[0].letsencryptKeyIv,
        letsencryptAccountKeyEncrypted: rows[0].letsencryptAccountKeyEncrypted,
        letsencryptAccountKeyIv: rows[0].letsencryptAccountKeyIv,
        letsencryptNotAfter: rows[0].letsencryptNotAfter,
        letsencryptLastAttemptAt: rows[0].letsencryptLastAttemptAt,
        letsencryptLastError: rows[0].letsencryptLastError,
        letsencryptWildcardCertPem: rows[0].letsencryptWildcardCertPem,
        letsencryptWildcardKeyEncrypted: rows[0].letsencryptWildcardKeyEncrypted,
        letsencryptWildcardKeyIv: rows[0].letsencryptWildcardKeyIv,
        letsencryptWildcardNotAfter: rows[0].letsencryptWildcardNotAfter,
        letsencryptWildcardLastAttemptAt: rows[0].letsencryptWildcardLastAttemptAt,
        letsencryptWildcardLastError: rows[0].letsencryptWildcardLastError,
        mldsaPublicKey: rows[0].mldsaPublicKey,
        mldsaPrivateKeyEncrypted: rows[0].mldsaPrivateKeyEncrypted,
        mldsaKeyIv: rows[0].mldsaKeyIv,
        nodeCaCertPem: rows[0].nodeCaCertPem,
        nodeCaKeyEncrypted: rows[0].nodeCaKeyEncrypted,
        nodeCaKeyIv: rows[0].nodeCaKeyIv,
        nodeLeafCertPem: rows[0].nodeLeafCertPem,
        nodeLeafKeyEncrypted: rows[0].nodeLeafKeyEncrypted,
        nodeLeafKeyIv: rows[0].nodeLeafKeyIv,
      };
    },

    async setPostQuantumIdentity(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set(data).where(eq(nodeIdentity.id, rows[0].id));
      }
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

    async clearNodeUrl() {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set({ nodeUrl: null }).where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async updateTlsCert(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            tlsCertPem: data.tlsCertPem,
            tlsKeyEncrypted: data.tlsKeyEncrypted,
            tlsKeyIv: data.tlsKeyIv,
            tlsFingerprint: data.tlsFingerprint,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async setTrustMode(mode) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set({ trustMode: mode }).where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async getCurrentCa() {
      const rows = await db.select().from(nodeCas).where(eq(nodeCas.role, 'current')).limit(1);
      return (rows[0] as StoredCa | undefined) ?? null;
    },

    async addCurrentCa(data) {
      await db.insert(nodeCas).values({ role: 'current', ...data });
    },

    async getNextCa() {
      const rows = await db.select().from(nodeCas).where(eq(nodeCas.role, 'next')).limit(1);
      return (rows[0] as StoredCa | undefined) ?? null;
    },

    async addNextCa(data) {
      await db.insert(nodeCas).values({ role: 'next', ...data });
    },

    async deleteNextCa() {
      await db.delete(nodeCas).where(eq(nodeCas.role, 'next'));
    },

    async getPreviousCa() {
      const rows = await db.select().from(nodeCas).where(eq(nodeCas.role, 'previous')).limit(1);
      return (rows[0] as StoredCa | undefined) ?? null;
    },

    async switchToNextCa(overlap) {
      // One step: the old CA keeps its copy of the new CA and the end of the overlap.
      await db.transaction(async (tx) => {
        await tx
          .update(nodeCas)
          .set({ role: 'previous', crossSignedPem: overlap.crossSignedPem, overlapEndsAt: overlap.endsAt })
          .where(eq(nodeCas.role, 'current'));
        await tx.update(nodeCas).set({ role: 'current' }).where(eq(nodeCas.role, 'next'));
      });
    },

    async setOverlap(overlap) {
      await db
        .update(nodeCas)
        .set({ crossSignedPem: overlap.crossSignedPem, overlapEndsAt: overlap.endsAt, overlapRemindedAt: null })
        .where(eq(nodeCas.role, 'previous'));
    },

    async setOverlapReminded(at) {
      await db.update(nodeCas).set({ overlapRemindedAt: at }).where(eq(nodeCas.role, 'previous'));
    },

    async deletePreviousCa() {
      await db.delete(nodeCas).where(eq(nodeCas.role, 'previous'));
    },

    async setDuckdnsConfig(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            duckdnsHostname: data.hostname,
            duckdnsTokenEncrypted: data.tokenEncrypted,
            duckdnsTokenIv: data.tokenIv,
            duckdnsAdminHostname: data.adminHostname,
            // The next update fills these in for the admin name as it is now.
            duckdnsAdminIp: null,
            duckdnsAdminLastSuccessAt: null,
            duckdnsAdminLastError: null,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async clearDuckdnsConfig() {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            duckdnsHostname: null,
            duckdnsTokenEncrypted: null,
            duckdnsTokenIv: null,
            duckdnsLastCheckedAt: null,
            duckdnsLastSuccessAt: null,
            duckdnsLastError: null,
            duckdnsAdminHostname: null,
            duckdnsAdminIp: null,
            duckdnsAdminLastSuccessAt: null,
            duckdnsAdminLastError: null,
            // The easy mode needs a Duck DNS name.
            trustMode: 'private',
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async recordDuckdnsCheck(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            duckdnsLastCheckedAt: data.checkedAt,
            duckdnsLastSuccessAt: data.successAt ?? undefined,
            duckdnsLastError: data.error ?? null,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async recordDuckdnsAdminCheck(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            duckdnsAdminIp: data.ip ?? undefined,
            duckdnsAdminLastSuccessAt: data.successAt ?? undefined,
            duckdnsAdminLastError: data.error ?? null,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async recordConnectivityCheck(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            connectivityLastCheckedAt: data.checkedAt,
            // Only overwrite the detected IP when we have a fresh one; preserve the
            // previous value when this tick's detection failed.
            connectivityLastDetectedIp: data.detectedIp ?? undefined,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async setWebhookConfig(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            webhookUrlEncrypted: data.urlEncrypted,
            webhookUrlIv: data.urlIv,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async clearWebhookConfig() {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db
          .update(nodeIdentity)
          .set({
            webhookUrlEncrypted: null,
            webhookUrlIv: null,
            webhookLastFiredAt: null,
            webhookLastError: null,
            webhookLastAddress: null,
            webhookLastKind: null,
          })
          .where(eq(nodeIdentity.id, rows[0].id));
      }
    },

    async recordWebhookFire(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length === 0) return;

      // Atomic guard: skip the write if webhook config was cleared during the
      // in-flight fire. Without this we'd resurrect stale lastAddress/lastKind
      // on a row whose URL is now null. Race window is the webhook timeout (10s).
      const updateValues: Record<string, unknown> = {
        webhookLastFiredAt: data.firedAt,
        webhookLastError: data.error,
      };

      // Only advance the change-detection cursor on successful delivery. On
      // failure we keep the previous address so the next tick re-fires the same
      // change instead of silently swallowing it forever.
      if (data.error === null && data.address !== undefined && data.kind !== undefined) {
        updateValues.webhookLastAddress = data.address;
        updateValues.webhookLastKind = data.kind;
      }

      await db
        .update(nodeIdentity)
        .set(updateValues)
        .where(and(eq(nodeIdentity.id, rows[0].id), isNotNull(nodeIdentity.webhookUrlEncrypted)));
    },

    async setLetsEncryptCert(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length === 0) return;

      await db
        .update(nodeIdentity)
        .set({
          letsencryptCertPem: data.certPem,
          letsencryptKeyEncrypted: data.keyEncrypted,
          letsencryptKeyIv: data.keyIv,
          letsencryptAccountKeyEncrypted: data.accountKeyEncrypted,
          letsencryptAccountKeyIv: data.accountKeyIv,
          letsencryptNotAfter: data.notAfter,
          letsencryptLastAttemptAt: data.attemptedAt,
          letsencryptLastError: null,
        })
        .where(eq(nodeIdentity.id, rows[0].id));
    },

    async clearLetsEncryptCert() {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length === 0) return;

      await db
        .update(nodeIdentity)
        .set({
          letsencryptCertPem: null,
          letsencryptKeyEncrypted: null,
          letsencryptKeyIv: null,
          letsencryptAccountKeyEncrypted: null,
          letsencryptAccountKeyIv: null,
          letsencryptNotAfter: null,
          letsencryptLastAttemptAt: null,
          letsencryptLastError: null,
        })
        .where(eq(nodeIdentity.id, rows[0].id));
    },

    async recordLetsEncryptError(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length === 0) return;

      await db
        .update(nodeIdentity)
        .set({
          letsencryptLastAttemptAt: data.attemptedAt,
          letsencryptLastError: data.error,
        })
        .where(eq(nodeIdentity.id, rows[0].id));
    },

    async setLetsEncryptWildcardCert(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length === 0) return;

      await db
        .update(nodeIdentity)
        .set({
          letsencryptWildcardCertPem: data.certPem,
          letsencryptWildcardKeyEncrypted: data.keyEncrypted,
          letsencryptWildcardKeyIv: data.keyIv,
          letsencryptWildcardNotAfter: data.notAfter,
          letsencryptWildcardLastAttemptAt: data.attemptedAt,
          letsencryptWildcardLastError: null,
        })
        .where(eq(nodeIdentity.id, rows[0].id));
    },

    async recordLetsEncryptWildcardError(data) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length === 0) return;

      await db
        .update(nodeIdentity)
        .set({
          letsencryptWildcardLastAttemptAt: data.attemptedAt,
          letsencryptWildcardLastError: data.error,
        })
        .where(eq(nodeIdentity.id, rows[0].id));
    },
  };
}
