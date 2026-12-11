import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { services } from './schema.js';
import type * as schema from './schema.js';

/** first-party: code in this repository. byo: an app you run yourself. managed: installed by the node (not built). */
export type ServiceTier = 'first-party' | 'byo' | 'managed';
/** path: reachable at /<name>/ on the node's doors. dedicated-port: a whole port of its own. */
export type ServiceExposure = 'path' | 'dedicated-port';
/** none: no route out. peers: only friends' nodes through the outbound proxy. internet: a loud opt-in. */
export type ServiceEgress = 'none' | 'peers' | 'internet';

export interface Service {
  id: string;
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure: ServiceExposure;
  egress: ServiceEgress;
  enabled: boolean;
  createdAt: Date;
}

export interface NewService {
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure?: ServiceExposure;
  egress?: ServiceEgress;
}

export interface ServicesDb {
  list(): Promise<Service[]>;
  listEnabled(): Promise<Service[]>;
  getByName(name: string): Promise<Service | null>;
  create(data: NewService): Promise<Service>;
  update(name: string, data: Partial<Omit<NewService, 'name'>> & { enabled?: boolean }): Promise<Service | null>;
  remove(name: string): Promise<boolean>;
  /** Insert the service only when no row with that name exists. Safe to run at every boot. */
  ensureSeed(data: NewService): Promise<void>;
}

function toService(r: typeof services.$inferSelect): Service {
  return {
    id: r.id,
    name: r.name,
    tier: r.tier as ServiceTier,
    upstreamUrl: r.upstreamUrl,
    exposure: r.exposure as ServiceExposure,
    egress: r.egress as ServiceEgress,
    enabled: r.enabled,
    createdAt: r.createdAt,
  };
}

/**
 * Create a Drizzle-backed ServicesDb: the one list of services your node offers.
 * The entry point reads it at boot to build the routes, and the dashboard edits it.
 *
 * @complexity O(1) per query (unique name)
 */
export function createServicesDb(db: PostgresJsDatabase<typeof schema>): ServicesDb {
  return {
    async list() {
      return (await db.select().from(services)).map(toService);
    },

    async listEnabled() {
      return (await db.select().from(services).where(eq(services.enabled, true))).map(toService);
    },

    async getByName(name) {
      const rows = await db.select().from(services).where(eq(services.name, name)).limit(1);
      return rows[0] ? toService(rows[0]) : null;
    },

    async create(data) {
      const [row] = await db
        .insert(services)
        .values({
          name: data.name,
          tier: data.tier,
          upstreamUrl: data.upstreamUrl,
          exposure: data.exposure ?? 'path',
          egress: data.egress ?? 'none',
        })
        .returning();

      return toService(row);
    },

    async update(name, data) {
      const [row] = await db.update(services).set(data).where(eq(services.name, name)).returning();
      return row ? toService(row) : null;
    },

    async remove(name) {
      const rows = await db.delete(services).where(eq(services.name, name)).returning();
      return rows.length > 0;
    },

    async ensureSeed(data) {
      const existing = await this.getByName(data.name);

      if (!existing) await this.create(data);
    },
  };
}
