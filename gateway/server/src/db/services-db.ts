import { eq, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { services } from './schema.js';
import type * as schema from './schema.js';

/** first-party: code in this repository. byo: an app you run yourself. managed: an app that a setup page added, which the node configures (you run the start command). */
export type ServiceTier = 'first-party' | 'byo' | 'managed';
/**
 * path: reachable at /<name>/ on the node's doors. dedicated-port: a whole port of its own.
 * host: reachable at <name>.<hash>.idknet on the admin door, for apps that need the root path.
 */
export type ServiceExposure = 'path' | 'dedicated-port' | 'host';
/** none: no route out. peers: only friends' nodes through the outbound proxy. internet: a loud opt-in. */
export type ServiceEgress = 'none' | 'peers' | 'internet';

export interface Service {
  id: string;
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure: ServiceExposure;
  egress: ServiceEgress;
  /** The app that a setup page added, such as 'gotosocial'. Null for other services. */
  app: string | null;
  enabled: boolean;
  createdAt: Date;
}

export interface NewService {
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure?: ServiceExposure;
  egress?: ServiceEgress;
  app?: string | null;
}

// Postgres's code for a unique-constraint violation.
const UNIQUE_VIOLATION = '23505';

/** A service with this name already exists. The routes answer 409. */
export class ServiceNameTakenError extends Error {
  constructor() {
    super('A service with this name already exists');
    this.name = 'ServiceNameTakenError';
  }
}

/**
 * Tell if a database error is a unique-constraint violation, also when Drizzle wraps it.
 *
 * @complexity O(1)
 */
function _isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;

  return e?.code === UNIQUE_VIOLATION || e?.cause?.code === UNIQUE_VIOLATION;
}

export interface ServicesDb {
  list(): Promise<Service[]>;
  listEnabled(): Promise<Service[]>;
  getByName(name: string): Promise<Service | null>;
  create(data: NewService): Promise<Service>;
  update(name: string, data: Partial<Omit<NewService, 'name'>> & { enabled?: boolean }): Promise<Service | null>;
  remove(name: string): Promise<boolean>;
  /** Add services that belong together, such as an app and its web client: all or none. */
  createMany(data: NewService[]): Promise<Service[]>;
  /** Remove services that belong together: all or none. Returns how many were removed. */
  removeMany(names: string[]): Promise<number>;
  /** Insert the service only when no row with that name exists. Safe to run at every boot. */
  ensureSeed(data: NewService): Promise<void>;
}

/**
 * The table row for a new service, with the defaults filled in.
 *
 * @complexity O(1)
 */
function _toRow(d: NewService): typeof services.$inferInsert {
  return {
    name: d.name,
    tier: d.tier,
    upstreamUrl: d.upstreamUrl,
    exposure: d.exposure ?? 'path',
    egress: d.egress ?? 'none',
    app: d.app ?? null,
  };
}

function toService(r: typeof services.$inferSelect): Service {
  return {
    id: r.id,
    name: r.name,
    tier: r.tier as ServiceTier,
    upstreamUrl: r.upstreamUrl,
    exposure: r.exposure as ServiceExposure,
    egress: r.egress as ServiceEgress,
    app: r.app,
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
      const [created] = await this.createMany([data]);
      return created;
    },

    async update(name, data) {
      const [row] = await db.update(services).set(data).where(eq(services.name, name)).returning();
      return row ? toService(row) : null;
    },

    async remove(name) {
      const rows = await db.delete(services).where(eq(services.name, name)).returning();
      return rows.length > 0;
    },

    async createMany(data) {
      try {
        return await db.transaction(async (tx) => {
          const rows = await tx.insert(services).values(data.map(_toRow)).returning();

          return rows.map(toService);
        });
      } catch (err) {
        if (_isUniqueViolation(err)) throw new ServiceNameTakenError();
        throw err;
      }
    },

    async removeMany(names) {
      if (names.length === 0) return 0;

      return db.transaction(async (tx) => {
        const rows = await tx.delete(services).where(inArray(services.name, names)).returning();
        return rows.length;
      });
    },

    async ensureSeed(data) {
      const existing = await this.getByName(data.name);

      if (!existing) await this.create(data);
    },
  };
}

// Implementation details exposed for unit testing
export const _test = { isUniqueViolation: _isUniqueViolation };
