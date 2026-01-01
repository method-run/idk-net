import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * System metadata table.
 * Used to verify database connectivity and schema version.
 */
export const systemMeta = pgTable('system_meta', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
