import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

// Hash domains are 8 hex characters (first 8 of SHA-256 of public key).
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

// Gateway port inside the Docker network. Peer requests go through the gateway
// (DNS resolves .idknet to the gateway), which routes to the local service.
const GATEWAY_PORT = 8080;

/**
 * Database adapter for guestbook entry storage.
 * Abstracts Drizzle ORM queries behind a testable interface.
 * Implemented by createGuestbookDb, mocked in tests.
 *
 * @complexity N/A (interface)
 */
export interface GuestbookDb {
  getAllEntries(): Promise<Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>>;
  createEntry(author: string, body: string, source: string, peerPublicKey: string | null): Promise<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>;
}

interface AuthenticatedRequest {
  user?: { username: string };
  peer?: { publicKey: string; nickname: string };
}

/**
 * Auth hook: accepts gateway-forwarded peer headers OR JWT cookie.
 * Peer identity is verified by the gateway and forwarded via x-peer-* headers.
 * Local users authenticate via JWT session cookie.
 * Used as preHandler hook for all guestbook routes.
 *
 * @complexity O(1)
 */
async function authHook(
  app: FastifyInstance,
  request: FastifyRequest & AuthenticatedRequest,
  reply: FastifyReply
): Promise<void> {
  // Check for gateway-forwarded peer identity headers
  const peerPublicKey = request.headers['x-peer-publickey'] as string | undefined;
  const peerNickname = request.headers['x-peer-nickname'] as string | undefined;

  if (peerPublicKey && peerNickname) {
    request.peer = { publicKey: peerPublicKey, nickname: peerNickname };
    return;
  }

  // Fall back to JWT cookie auth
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
}

/**
 * Register guestbook entry API routes on the Fastify instance.
 * Provides GET /entries and POST /entries with auth (JWT or gateway-forwarded peer headers).
 * Used by buildApp to mount the guestbook API.
 *
 * @complexity O(1) per route registration
 */
export async function registerEntryRoutes(
  app: FastifyInstance,
  db: GuestbookDb,
  /** Override peer guestbook base URL for testing. In production, DNS resolves .idknet domains. */
  peerGuestbookUrlOverride?: string,
): Promise<void> {
  app.addHook('preHandler', async (request, reply) => {
    await authHook(app, request as FastifyRequest & AuthenticatedRequest, reply);
  });

  app.get('/entries', async () => {
    return db.getAllEntries();
  });

  app.post('/entries', async (request, reply) => {
    const { body, targetDomain } = request.body as { body: string; targetDomain?: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    // Forward to peer's guestbook if targetDomain is specified
    if (targetDomain) {
      if (!peerGuestbookUrlOverride && !HASH_DOMAIN_PATTERN.test(targetDomain)) {
        return reply.status(400).send({ error: 'Invalid targetDomain format' });
      }

      const peerUrl = peerGuestbookUrlOverride || `http://guestbook.${targetDomain}.idknet:${GATEWAY_PORT}`;

      try {
        const peerResponse = await fetch(`${peerUrl}/entries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body }),
        });

        const peerBody = await peerResponse.text();
        reply.status(peerResponse.status);
        reply.header('Content-Type', 'application/json');
        return reply.send(peerBody);
      } catch {
        return reply.status(502).send({ error: 'Failed to reach peer guestbook' });
      }
    }

    const authRequest = request as FastifyRequest & AuthenticatedRequest;

    if (authRequest.peer) {
      // Peer request (identity forwarded by gateway)
      const entry = await db.createEntry(
        authRequest.peer.nickname,
        body,
        'peer',
        authRequest.peer.publicKey
      );
      return reply.status(201).send(entry);
    }

    // Local user request
    const { username } = authRequest.user!;
    const entry = await db.createEntry(username, body, 'local', null);
    return reply.status(201).send(entry);
  });
}
