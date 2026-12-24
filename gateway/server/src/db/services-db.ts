import { eq, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { services } from './schema.js';
import { isUniqueViolation } from './errors.js';
import type * as schema from './schema.js';

/** first-party: code in this repository. byo: an app you run yourself. managed: an app that a setup page added, which the node configures (you run the start command). */
export type ServiceTier = 'first-party' | 'byo' | 'managed';
/**
 * path: reachable at /<name>/ on the node's doors. dedicated-port: a whole port of its own.
 * host: reachable at <name>.<hash>.idknet, for apps that need the root path: by your devices on the admin door,
 * and by friends' nodes when egress is peers (services/friend-access.ts).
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
  /** The service this one belongs to, such as the GoToSocial app for its web client. The admin panel shows them as one. */
  partOf: string | null;
  /**
   * The first path segments that friends' nodes can not reach, such as `api` for `/api/v1/…`,
   * as stored. Null: the default for the service's kind. Read it with friendRefusedPathsFor
   * (services/friend-access.ts), which also checks its shape.
   */
  friendRefusedPaths: string[] | null;
  /**
   * The app's public name, such as `social.alice.duckdns.org`, stored when you added it in
   * the easy mode. Null: the app has only its `.idknet` name. It never changes by itself.
   */
  publicHost: string | null;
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
  partOf?: string | null;
  /** Null or left out: the default for the service's kind. */
  friendRefusedPaths?: string[] | null;
  /** The app's public name, in lower case. Left out: none. */
  publicHost?: string | null;
}

/** The fields that update() may change. */
export type ServiceUpdate = Partial<Omit<NewService, 'name'>> & { enabled?: boolean };

/** A service with this name already exists. The routes answer 409. */
export class ServiceNameTakenError extends Error {
  constructor() {
    super('A service with this name already exists');
    this.name = 'ServiceNameTakenError';
  }
}

export interface ServicesDb {
  list(): Promise<Service[]>;
  listEnabled(): Promise<Service[]>;
  getByName(name: string): Promise<Service | null>;
  /** The service whose stored public name is this host name (lower case, no port), or null. */
  getByPublicHost(host: string): Promise<Service | null>;
  create(data: NewService): Promise<Service>;
  update(name: string, data: ServiceUpdate): Promise<Service | null>;
  remove(name: string): Promise<boolean>;
  /** Add services that belong together, such as an app and its web client: all or none. */
  createMany(data: NewService[]): Promise<Service[]>;
  /** Remove services that belong together: all or none. Returns how many were removed. */
  removeMany(names: string[]): Promise<number>;
  /** Insert the service only when no row with that name exists. Safe to run at every boot. */
  ensureSeed(data: NewService): Promise<void>;
}

/**
 * Put a refuse list in the one form that the friends' door checks: lower case, with no `/`
 * at the start or end, and no empty or repeated entries. So `['API', '/Admin/']` becomes
 * `['api', 'admin']`. Used when a list is written, and by the friends' door when it reads one.
 *
 * @complexity O(k) where k is the total length of the entries
 */
export function normalizeFriendRefusedPaths(paths: readonly string[]): string[] {
  const normalized = paths.map((path) => path.toLowerCase().replace(/^\/+|\/+$/g, '')).filter((path) => path !== '');

  return [...new Set(normalized)];
}

/**
 * A stored refuse list in its normal form. Null stays null: the node never writes a default.
 *
 * @complexity O(k) where k is the total length of the entries
 */
function _storedFriendRefusedPaths(paths: string[] | null | undefined): string[] | null {
  return paths ? normalizeFriendRefusedPaths(paths) : null;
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
    partOf: d.partOf ?? null,
    friendRefusedPaths: _storedFriendRefusedPaths(d.friendRefusedPaths),
    publicHost: d.publicHost ?? null,
  };
}

/**
 * The table changes for an update. A refuse list is normalized; null stays null.
 *
 * @complexity O(k) where k is the total length of the list's entries
 */
function _toUpdate(data: ServiceUpdate): ServiceUpdate {
  if (data.friendRefusedPaths === undefined) return data;

  return { ...data, friendRefusedPaths: _storedFriendRefusedPaths(data.friendRefusedPaths) };
}

/**
 * A table row as a Service.
 *
 * @complexity O(1)
 */
function toService(r: typeof services.$inferSelect): Service {
  return {
    id: r.id,
    name: r.name,
    tier: r.tier as ServiceTier,
    upstreamUrl: r.upstreamUrl,
    exposure: r.exposure as ServiceExposure,
    egress: r.egress as ServiceEgress,
    app: r.app,
    partOf: r.partOf,
    friendRefusedPaths: r.friendRefusedPaths,
    publicHost: r.publicHost,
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

    async getByPublicHost(host) {
      const rows = await db.select().from(services).where(eq(services.publicHost, host)).limit(1);
      return rows[0] ? toService(rows[0]) : null;
    },

    async create(data) {
      const [created] = await this.createMany([data]);
      return created;
    },

    async update(name, data) {
      const [row] = await db.update(services).set(_toUpdate(data)).where(eq(services.name, name)).returning();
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
        if (isUniqueViolation(err)) throw new ServiceNameTakenError();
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
export const _test = { toRow: _toRow, toUpdate: _toUpdate };
