import type { FastifyInstance } from 'fastify';
import type { IdentityService } from './service.js';
import type { DuckdnsLoop } from './duckdns-loop.js';
import { SESSION_COOKIE } from '../constants.js';

// Duck DNS hostname is the user-portion only (before .duckdns.org). 1-63 chars,
// lowercase letters/digits/hyphens, no leading/trailing hyphen — matches what
// Duck DNS accepts at signup.
const DUCKDNS_HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Duck DNS tokens are UUIDs. Accept a slightly broader hex+dash shape rather
// than strict UUID format — Duck DNS has rotated formats over the years and
// the validation is just to catch obvious paste mistakes, not to certify the
// token works (the next refresh tick will tell us that).
const DUCKDNS_TOKEN_PATTERN = /^[a-f0-9-]{8,64}$/i;

/**
 * Register identity API routes on the Fastify instance.
 * Provides GET /identity and PUT /identity/nickname with JWT verification.
 * Used by buildApp to mount identity endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerIdentityRoutes(
  app: FastifyInstance,
  identityService: IdentityService,
  duckdnsLoop?: DuckdnsLoop,
): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.status(401).send({ error: 'Unauthorized' });
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      request.user = decoded;
    } catch {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/identity', async () => {
    return identityService.getIdentity();
  });

  app.put('/identity/nickname', async (request, reply) => {
    const { nickname } = request.body as { nickname: string };

    if (!nickname?.trim()) {
      return reply.status(400).send({ error: 'Nickname is required' });
    }

    await identityService.updateNickname(nickname.trim());

    return { ok: true };
  });

  app.put('/identity/node-url', async (request, reply) => {
    const { nodeUrl } = request.body as { nodeUrl: string };

    if (!nodeUrl?.trim()) {
      return reply.status(400).send({ error: 'Node URL is required' });
    }

    const trimmed = nodeUrl.trim();

    try {
      const url = new URL(trimmed);

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return reply.status(400).send({ error: 'Node URL must use http or https' });
      }
    } catch {
      return reply.status(400).send({ error: 'Invalid URL' });
    }

    await identityService.updateNodeUrl(trimmed);

    return { ok: true };
  });

  app.get('/identity/duckdns', async () => {
    // Status only — never expose the token over HTTP. Saved config existence
    // is inferable from `hostname` being non-null.
    return identityService.getDuckdnsStatus();
  });

  app.put('/identity/duckdns', async (request, reply) => {
    const { hostname, token } = request.body as { hostname?: string; token?: string };

    if (!hostname?.trim() || !token?.trim()) {
      return reply.status(400).send({ error: 'Both hostname and token are required' });
    }

    const trimmedHostname = hostname.trim().toLowerCase();
    const trimmedToken = token.trim();

    if (!DUCKDNS_HOSTNAME_PATTERN.test(trimmedHostname)) {
      return reply
        .status(400)
        .send({ error: 'Hostname must be 1-63 chars of lowercase letters, digits, or hyphens (no leading/trailing hyphen)' });
    }

    if (!DUCKDNS_TOKEN_PATTERN.test(trimmedToken)) {
      return reply.status(400).send({ error: 'Token looks malformed (expected hex/dash characters)' });
    }

    await identityService.setDuckdnsConfig({ hostname: trimmedHostname, token: trimmedToken });

    // Kick off an immediate refresh so the admin sees fast feedback rather than
    // waiting up to 5 minutes for the next scheduled tick.
    if (duckdnsLoop) {
      await duckdnsLoop.triggerNow();
    }

    return identityService.getDuckdnsStatus();
  });

  app.delete('/identity/duckdns', async () => {
    await identityService.clearDuckdnsConfig();
    return { ok: true };
  });

  app.post('/identity/duckdns/check', async (_request, reply) => {
    const config = await identityService.getDuckdnsConfig();

    if (!config) {
      return reply.status(400).send({ error: 'Duck DNS is not configured' });
    }

    if (duckdnsLoop) {
      await duckdnsLoop.triggerNow();
    }

    return identityService.getDuckdnsStatus();
  });
}
