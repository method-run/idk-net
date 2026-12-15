import type { FastifyInstance } from 'fastify';
import type { ServicesDb, ServiceTier, ServiceExposure, ServiceEgress } from '../db/services-db.js';
import { requireSessionJson } from '../auth/middleware.js';

const TIERS: readonly ServiceTier[] = ['first-party', 'byo', 'managed'];
const EXPOSURES: readonly ServiceExposure[] = ['path', 'dedicated-port'];
const EGRESSES: readonly ServiceEgress[] = ['none', 'peers', 'internet'];

// A service name becomes a top-level path prefix (/<name>/) on both doors, so it must
// be one safe path segment and must not shadow a gateway route. Keep this list in step
// with the top-level prefixes that buildPeerApp and buildAdminApp register.
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,30}$/;
const RESERVED_NAMES = new Set([
  // Calls between nodes use `node.<hash>.idknet` (NODE_LABEL in proxy/idknet-host.ts).
  'node',
  'admin',
  'auth',
  'identity',
  'peers',
  'internal',
  'peer-rpc',
  'device-rpc',
  'services',
  'enroll',
  'info',
]);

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

  return { ok: true, value: { name, tier: b.tier as ServiceTier, upstreamUrl: b.upstreamUrl, exposure, egress } };
}

/**
 * Register the /services routes on the admin door: list, add, change, and remove the
 * services your node offers. A password session is required.
 * The gateway builds its routes from the table at boot, so a change here takes
 * effect at the next restart. The Services page says so.
 *
 * @complexity O(1) per route registration
 */
export async function registerServicesAdminRoutes(app: FastifyInstance, servicesDb: ServicesDb): Promise<void> {
  await app.register(async function protectedServiceRoutes(app) {
    app.addHook('onRequest', requireSessionJson(app));

    app.get('/services', async () => {
      return servicesDb.list();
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

      const service = await servicesDb.create(validated.value);
      return reply.status(201).send(service);
    });

    app.put('/services/:name', async (request, reply) => {
      const { name } = request.params as { name: string };
      const b = (request.body ?? {}) as Record<string, unknown>;
      const updates: { upstreamUrl?: string; exposure?: ServiceExposure; egress?: ServiceEgress; enabled?: boolean } =
        {};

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
export const _test = { validateNew, NAME_PATTERN, RESERVED_NAMES };
