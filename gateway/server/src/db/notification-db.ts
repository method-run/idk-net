import { eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { notificationProvider, nodeIdentity } from './schema.js';
import type * as schema from './schema.js';

/**
 * SMTP provider config the admin has configured, as stored in DB.
 * Password is encrypted; consumers use NotificationService to decrypt for sending.
 */
export interface NotificationProviderRow {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPasswordEncrypted: string;
  smtpPasswordIv: string;
  smtpFrom: string;
  notifyEmailTo: string;
  lastSentAt: Date | null;
  lastSendError: string | null;
}

export interface SetProviderInput {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPasswordEncrypted: string;
  smtpPasswordIv: string;
  smtpFrom: string;
  notifyEmailTo: string;
}

export interface RecordSendInput {
  sentAt: Date | null;
  error: string | null;
}

export interface NotificationDb {
  getProvider(): Promise<NotificationProviderRow | null>;
  setProvider(input: SetProviderInput): Promise<void>;
  clearProvider(): Promise<void>;
  recordSend(input: RecordSendInput): Promise<void>;
}

/**
 * Create a Drizzle-backed NotificationDb adapter.
 * All operations target the single notification_provider row keyed on
 * the current node_identity row. Used by NotificationService.
 *
 * @complexity O(1)
 */
export function createNotificationDb(db: PostgresJsDatabase<typeof schema>): NotificationDb {
  async function _getIdentityId(): Promise<string | null> {
    const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

    return rows.length > 0 ? rows[0].id : null;
  }

  return {
    async getProvider() {
      const rows = await db.select().from(notificationProvider).limit(1);

      if (rows.length === 0) return null;

      return {
        smtpHost: rows[0].smtpHost,
        smtpPort: rows[0].smtpPort,
        smtpSecure: rows[0].smtpSecure,
        smtpUsername: rows[0].smtpUsername,
        smtpPasswordEncrypted: rows[0].smtpPasswordEncrypted,
        smtpPasswordIv: rows[0].smtpPasswordIv,
        smtpFrom: rows[0].smtpFrom,
        notifyEmailTo: rows[0].notifyEmailTo,
        lastSentAt: rows[0].lastSentAt,
        lastSendError: rows[0].lastSendError,
      };
    },

    async setProvider(input) {
      const identityId = await _getIdentityId();

      if (!identityId) {
        throw new Error('Cannot set notification provider: node identity not yet provisioned');
      }

      await db
        .insert(notificationProvider)
        .values({
          identityId,
          ...input,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: notificationProvider.identityId,
          set: {
            smtpHost: input.smtpHost,
            smtpPort: input.smtpPort,
            smtpSecure: input.smtpSecure,
            smtpUsername: input.smtpUsername,
            smtpPasswordEncrypted: input.smtpPasswordEncrypted,
            smtpPasswordIv: input.smtpPasswordIv,
            smtpFrom: input.smtpFrom,
            notifyEmailTo: input.notifyEmailTo,
            // Clear prior send state so the admin doesn't see a stale error
            // referencing the old config.
            lastSentAt: null,
            lastSendError: null,
            updatedAt: new Date(),
          },
        });
    },

    async clearProvider() {
      const identityId = await _getIdentityId();

      if (!identityId) return;

      await db.delete(notificationProvider).where(eq(notificationProvider.identityId, identityId));
    },

    async recordSend(input) {
      const identityId = await _getIdentityId();

      if (!identityId) return;

      await db
        .update(notificationProvider)
        .set({
          lastSentAt: input.sentAt ?? sql`last_sent_at`,
          lastSendError: input.error,
          updatedAt: new Date(),
        })
        .where(eq(notificationProvider.identityId, identityId));
    },
  };
}
