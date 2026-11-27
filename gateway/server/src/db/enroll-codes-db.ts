import { and, eq, isNull, gt } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { enrollCodes } from './schema.js';
import type * as schema from './schema.js';

/**
 * SHA-256 hex of an enrollment code. Only the hash is stored and compared, so a
 * copy of the database cannot redeem a live code. The code is random and long, so
 * a fast hash is enough.
 *
 * @complexity O(n) in code length
 */
export function hashEnrollCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

export interface EnrollCodesDb {
  /** Store a new code's hash and when it runs out. */
  create(data: { codeHash: string; expiresAt: Date }): Promise<void>;
  /**
   * Use up a code: mark it used only if it exists, has not run out, and is unused.
   * Returns true when the code was good. One UPDATE does it, so two devices that
   * redeem the same code at once cannot both win.
   */
  consume(codeHash: string, now: Date): Promise<boolean>;
}

/**
 * Create a Drizzle-backed EnrollCodesDb for the one-time enrollment codes you
 * issue from the dashboard. Used by the device routes on the admin door.
 *
 * @complexity O(1) per query (lookup by code_hash)
 */
export function createEnrollCodesDb(db: PostgresJsDatabase<typeof schema>): EnrollCodesDb {
  return {
    async create(data) {
      await db.insert(enrollCodes).values({ codeHash: data.codeHash, expiresAt: data.expiresAt });
    },

    async consume(codeHash, now) {
      const rows = await db.update(enrollCodes)
        .set({ usedAt: now })
        .where(and(
          eq(enrollCodes.codeHash, codeHash),
          isNull(enrollCodes.usedAt),
          gt(enrollCodes.expiresAt, now),
        ))
        .returning();

      return rows.length > 0;
    },
  };
}
