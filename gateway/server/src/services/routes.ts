import type { FastifyInstance } from 'fastify';
import {
  ServiceNameTakenError,
  type ServicesDb,
  type ServiceTier,
  type ServiceExposure,
  type ServiceEgress,
  type Service,
} from '../db/services-db.js';
import { requireSessionJson } from '../auth/middleware.js';
import { registerGoToSocialRoutes, type ServicesSetupContext } from './apps/gotosocial.js';
import { friendRefusedPathsFor, isOpenToFriends, type FriendAccessLog } from './friend-access.js';
import { isServiceUp } from './health.js';
import { HOST_LABEL_PATTERN, NAME_PATTERN, RESERVED_NAMES } from './names.js';

export type { AppsNetwork, ServicesSetupContext } from './apps/gotosocial.js';

const TIERS: readonly ServiceTier[] = ['first-party', 'byo', 'managed'];
const EXPOSURES: readonly ServiceExposure[] = ['path', 'dedicated-port', 'host'];
const EGRESSES: readonly ServiceEgress[] = ['none', 'peers', 'internet'];

interface Validated {
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure: ServiceExposure;
  egress: ServiceEgress;
}

/** An upstream must parse and speak http or https, because the proxy dials only those. */
function isValidUpstream(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** A service as the Services page gets it: with what friends' nodes may reach. */
export interface ServiceWithFriendAccess extends Omit<Service, 'friendRefusedPaths'> {
  /** Friends' nodes reach this service when it is on. */
  openToFriends: boolean;
  /** The paths that friends can not reach: the service's own list, or the default for its kind. */
  friendRefusedPaths: string[];
}

/**
 * Add what friends' nodes may reach to a service, for the Services page. The page shows it
 * and keeps no copy of the rule. A service that is off counts as on here, so the page can
 * say what friends reach when you turn it on.
 *
 * @complexity O(k) where k is the length of the refuse list
 */
function _withFriendAccess(service: Service, log?: FriendAccessLog): ServiceWithFriendAccess {
  return {
    ...service,
    openToFriends: isOpenToFriends({ ...service, enabled: true }),
    friendRefusedPaths: friendRefusedPathsFor(service, log),
  };
}

/**
 * The public name a `host` service gets when you add it in the easy mode, such as
 * `social.alice.duckdns.org`, or null: outside the easy mode, or for a service that is not
 * reached by name. The name is stored once and never follows a later mode change.
 *
 * @complexity O(1) plus one read of the trust mode
 */
async function _publicHostFor(
  name: string,
  exposure: ServiceExposure | undefined,
  setup: ServicesSetupContext,
): Promise<string | null> {
  if (exposure !== 'host' || !setup.getPublicAppDomain) return null;

  const domain = await setup.getPublicAppDomain();

  return domain ? `${name}.${domain}` : null;
}

/** Check a new service from the dashboard, and return either the clean row or the message to show. */
function validateNew(body: unknown): { ok: true; value: Validated } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim() : '';

  if (!NAME_PATTERN.test(name)) {
    return {
      ok: false,
      error: 'name must be lowercase letters, digits and hyphens, starting with a letter (max 31 chars)',
    };
  }

  if (RESERVED_NAMES.has(name)) {
    return { ok: false, error: `name '${name}' is reserved by the gateway` };
  }

  if (!TIERS.includes(b.tier as ServiceTier)) {
    return { ok: false, error: `tier must be one of: ${TIERS.join(', ')}` };
  }

  if (typeof b.upstreamUrl !== 'string' || !isValidUpstream(b.upstreamUrl)) {
    return { ok: false, error: 'upstreamUrl must be a valid http(s) URL' };
  }

  const exposure = b.exposure === undefined ? 'path' : (b.exposure as ServiceExposure);

  if (!EXPOSURES.includes(exposure)) {
    return { ok: false, error: `exposure must be one of: ${EXPOSURES.join(', ')}` };
  }

  const egress = b.egress === undefined ? 'none' : (b.egress as ServiceEgress);

  if (!EGRESSES.includes(egress)) {
    return { ok: false, error: `egress must be one of: ${EGRESSES.join(', ')}` };
  }

  if (exposure === 'host' && !HOST_LABEL_PATTERN.test(name)) {
    return { ok: false, error: 'a service reached by name can not end with a hyphen' };
  }

  return { ok: true, value: { name, tier: b.tier as ServiceTier, upstreamUrl: b.upstreamUrl, exposure, egress } };
}

/**
 * Register the /services routes on the admin door: list, add, change, and remove the
 * services your node offers. A password session is required.
 * The gateway builds the `/<name>/` path routes from the table at boot, so a change to a
 * path service takes effect at the next restart. A `host` service works at once, because
 * the admin door reads the table on each request. The Services page says so.
 *
 * @complexity O(1) per route registration
 */
export async function registerServicesAdminRoutes(
  app: FastifyInstance,
  servicesDb: ServicesDb,
  setup: ServicesSetupContext = { lanIp: null },
): Promise<void> {
  await app.register(async function protectedServiceRoutes(app) {
    app.addHook('onRequest', requireSessionJson(app));

    // The node owns the rule for who reaches what, so the Services page only shows it.
    app.get('/services', async (request) => {
      return (await servicesDb.list()).map((s) => _withFriendAccess(s, request.log));
    });

    // What the setup pages need to build your commands: the node's hash, its home
    // address, and the apps network.
    app.get('/services/setup-info', async () => {
      return {
        hashDomain: setup.ownHashDomain ?? null,
        lanIp: setup.lanIp,
        appsNetwork: setup.apps?.network ?? null,
        gatewayIp: setup.apps?.gatewayIp ?? null,
        appsPort: setup.apps?.httpsPort ?? null,
        publicAppsPort: setup.publicAppsOutsidePort ?? 443,
      };
    });

    registerGoToSocialRoutes(app, servicesDb, setup);

    // Is the service up? The setup page asks this every few seconds while it is open.
    // A service that is off is not up, because the door does not send to it.
    app.get('/services/:name/health', async (request, reply) => {
      const { name } = request.params as { name: string };
      const service = await servicesDb.getByName(name);

      if (!service) {
        return reply.status(404).send({ error: 'Service not found' });
      }

      return { up: service.enabled && (await isServiceUp(service.upstreamUrl)) };
    });

    app.post('/services', async (request, reply) => {
      const validated = validateNew(request.body);

      if (!validated.ok) {
        return reply.status(400).send({ error: validated.error });
      }

      const existing = await servicesDb.getByName(validated.value.name);

      if (existing) {
        return reply.status(409).send({ error: `A service named '${validated.value.name}' already exists` });
      }

      try {
        const publicHost = await _publicHostFor(validated.value.name, validated.value.exposure, setup);
        const service = await servicesDb.create({ ...validated.value, publicHost });
        return reply.status(201).send(service);
      } catch (err) {
        if (err instanceof ServiceNameTakenError) {
          return reply.status(409).send({ error: `A service named '${validated.value.name}' already exists` });
        }

        throw err;
      }
    });

    app.put('/services/:name', async (request, reply) => {
      const { name } = request.params as { name: string };
      const b = (request.body ?? {}) as Record<string, unknown>;
      const updates: {
        upstreamUrl?: string;
        exposure?: ServiceExposure;
        egress?: ServiceEgress;
        enabled?: boolean;
        publicHost?: string;
      } = {};

      if (b.upstreamUrl !== undefined) {
        if (typeof b.upstreamUrl !== 'string' || !isValidUpstream(b.upstreamUrl)) {
          return reply.status(400).send({ error: 'upstreamUrl must be a valid http(s) URL' });
        }

        updates.upstreamUrl = b.upstreamUrl;
      }

      if (b.exposure !== undefined) {
        if (!EXPOSURES.includes(b.exposure as ServiceExposure)) {
          return reply.status(400).send({ error: `exposure must be one of: ${EXPOSURES.join(', ')}` });
        }

        if (b.exposure === 'host' && !HOST_LABEL_PATTERN.test(name)) {
          return reply.status(400).send({ error: 'a service reached by name can not end with a hyphen' });
        }

        updates.exposure = b.exposure as ServiceExposure;
      }

      if (b.egress !== undefined) {
        if (!EGRESSES.includes(b.egress as ServiceEgress)) {
          return reply.status(400).send({ error: `egress must be one of: ${EGRESSES.join(', ')}` });
        }

        updates.egress = b.egress as ServiceEgress;
      }

      if (b.enabled !== undefined) {
        if (typeof b.enabled !== 'boolean') {
          return reply.status(400).send({ error: 'enabled must be a boolean' });
        }

        updates.enabled = b.enabled;
      }

      if (Object.keys(updates).length === 0) {
        return reply.status(400).send({ error: 'No updatable fields provided' });
      }

      // A service that becomes reachable by name in the easy mode gets its public name now,
      // once. A service that has one keeps it.
      if (updates.exposure === 'host') {
        const existing = await servicesDb.getByName(name);
        const publicHost = existing?.publicHost ? null : await _publicHostFor(name, 'host', setup);

        if (publicHost) updates.publicHost = publicHost;
      }

      const service = await servicesDb.update(name, updates);

      if (!service) {
        return reply.status(404).send({ error: 'Service not found' });
      }

      return service;
    });

    app.delete('/services/:name', async (request, reply) => {
      const { name } = request.params as { name: string };
      const removed = await servicesDb.remove(name);

      if (!removed) {
        return reply.status(404).send({ error: 'Service not found' });
      }

      return { ok: true };
    });
  });
}

// Implementation details exposed for unit testing
export const _test = { validateNew, withFriendAccess: _withFriendAccess, NAME_PATTERN, RESERVED_NAMES };
