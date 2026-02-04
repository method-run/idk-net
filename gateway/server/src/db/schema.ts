import { pgTable, uuid, varchar, timestamp } from 'drizzle-orm/pg-core';

/**
 * Stores hashed credentials for the node owner.
 * Single-row table for first-boot password setup and login verification.
 * Used by auth routes to validate login attempts.
 *
 * @complexity O(1) per query (single row)
 */
export const ownerCredentials = pgTable('owner_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 255 }).notNull().default('owner'),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
