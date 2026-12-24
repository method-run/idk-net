import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authenticatePasswordSession } from '../auth/middleware.js';
import { OwnerTunnelError, type OwnerTunnelErrorCode, type OwnerTunnelService } from './service.js';

// The same limit as the column, and as a trusted device's nickname.
const DEVICE_NAME_MAX_LEN = 64;

// Control characters, such as a new line, never belong in a device's name.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

// A device id is a UUID. Any other value can not name a device.
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// What the owner reads when the node can not add a device.
const ADD_ERRORS: Record<OwnerTunnelErrorCode, { status: number; error: string }> = {
  'write-failed': {
    status: 503,
    error:
      'The node could not write the tunnel settings, so the tunnel is off. See the gateway log lines that start with [tunnel].',
  },
  'no-endpoint': {
    status: 409,
    error:
      'The node does not know its public address. Set the Public Endpoint or Duck DNS in Settings, then add the device again.',
  },
  'tunnel-full': { status: 409, error: 'The tunnel has no free address. Revoke a device you no longer use.' },
};

// What the owner reads when a revoke is in the database but not in the tunnel yet.
const REVOKE_NOT_APPLIED = 'The revoke is not applied yet. The tunnel is off until the node can write its settings.';

// The answer when the compose file gives the gateway no tunnel.
const UNCONFIGURED_STATUS = {
  configured: false,
  thisDeviceId: null,
  running: false,
  applying: false,
  writeFailed: false,
  port: null,
  endpoint: null,
  nodeAddress: null,
  hashDomain: null,
  nodeKeyFingerprint: null,
  devices: [],
} as const;

/**
 * Read a device name from a request body: trimmed, 1 to 64 characters, and no control
 * characters, which could add a line to a file. Null for anything else.
 *
 * @complexity O(n) where n is the length of the name
 */
function parseDeviceName(body: unknown): string | null {
  const name = ((body ?? {}) as { name?: unknown }).name;
  const trimmed = typeof name === 'string' ? name.trim() : '';

  return trimmed && trimmed.length <= DEVICE_NAME_MAX_LEN && !CONTROL_CHARACTERS.test(trimmed) ? trimmed : null;
}

interface OwnerTunnelRoutesOptions {
  /** Null when the compose file gives the gateway no tunnel (IDK_WG_CONFIG_DIR). */
  ownerTunnel: OwnerTunnelService | null;
}

/**
 * Register the owner tunnel's admin routes: the tunnel's state and device list, add a
 * device (its config comes back once, for the QR code and the `.conf` file), and revoke
 * one. Only a password session may use them, like trusted devices: a lost phone can not
 * add another device or remove yours.
 *
 * @complexity O(1) per route registration
 */
export async function registerOwnerTunnelRoutes(
  app: FastifyInstance,
  options: OwnerTunnelRoutesOptions,
): Promise<void> {
  const { ownerTunnel } = options;

  /**
   * Answer 401 unless the request has a password session. True when it may go on.
   *
   * @complexity O(1)
   */
  function requireAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
    if (authenticatePasswordSession(app, request)) return true;

    reply.status(401).send({ error: 'Admin session required' });
    return false;
  }

  app.get('/owner-tunnel', async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;

    if (!ownerTunnel) return UNCONFIGURED_STATUS;

    // The device you are using now, when you came through the tunnel, so the page can mark it.
    return { configured: true, ...(await ownerTunnel.status()), thisDeviceId: request.tunnelDevice?.id ?? null };
  });

  app.post('/owner-tunnel/devices', async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;

    if (!ownerTunnel) {
      return reply
        .status(503)
        .send({ error: 'The tunnel is off. See the gateway log lines that start with [tunnel].' });
    }

    const name = parseDeviceName(request.body);

    if (!name) {
      return reply.status(400).send({ error: `Give the device a name of 1 to ${DEVICE_NAME_MAX_LEN} characters` });
    }

    try {
      const added = await ownerTunnel.addDevice(name);
      // The config holds the device's private key. No cache may keep it.
      reply.header('cache-control', 'no-store');
      return reply.status(201).send(added);
    } catch (err) {
      if (!(err instanceof OwnerTunnelError)) throw err;

      const { status, error } = ADD_ERRORS[err.code];
      return reply.status(status).send({ error });
    }
  });

  app.post('/owner-tunnel/devices/:id/revoke', async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;

    if (!ownerTunnel) return reply.status(404).send({ error: 'Device not found' });

    const { id } = request.params as { id: string };

    if (!DEVICE_ID.test(id)) return reply.status(404).send({ error: 'Device not found' });

    try {
      if (!(await ownerTunnel.revokeDevice(id))) return reply.status(404).send({ error: 'Device not found' });
    } catch (err) {
      if (!(err instanceof OwnerTunnelError)) throw err;

      return reply.status(503).send({ error: REVOKE_NOT_APPLIED });
    }

    return { ok: true };
  });
}
