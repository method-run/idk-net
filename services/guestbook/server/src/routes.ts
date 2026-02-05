import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifySignature } from './crypto/verification.js';
import type { TrustClient } from './trust-client.js';
import { RAW_BODY } from './app.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

export interface GuestbookDb {
  getAllEntries(): Promise<Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>>;
  createEntry(author: string, body: string, source: string, peerPublicKey: string | null): Promise<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>;
}

interface AuthenticatedRequest {
  user?: { username: string };
  peer?: { publicKey: string; nickname: string };
}

/**
 * Dual auth hook: accepts JWT cookie OR Ed25519 signature.
 * Local users authenticate via JWT, remote peers via signed requests.
 * Used as preHandler hook for all guestbook routes.
 *
 * @complexity O(n) where n is body length (for signature verification)
 */
async function dualAuthHook(
  app: FastifyInstance,
  trustClient: TrustClient | null,
  request: FastifyRequest & AuthenticatedRequest,
  reply: FastifyReply
): Promise<void> {
  const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
  const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;

  // Try signature auth first if headers are present
  if (signatureHeader && publicKeyHeader) {
    if (!trustClient) {
      return reply.status(500).send({ error: 'Trust client not configured' });
    }

    // Use preserved raw body for accurate signature verification.
    // JSON.stringify(request.body) may not match original bytes due to parsing.
    const rawBody = request[RAW_BODY] ?? null;
    const result = await verifySignature(
      request.method,
      request.url,
      rawBody,
      signatureHeader,
      publicKeyHeader
    );

    if (!result.valid) {
      return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });
    }

    // Check trust store
    const peer = await trustClient.getPeerByPublicKey(publicKeyHeader);

    if (!peer) {
      return reply.status(403).send({ error: 'Unknown peer' });
    }

    if (peer.status !== 'trusted') {
      return reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
    }

    request.peer = { publicKey: publicKeyHeader, nickname: peer.nickname };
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
 * Provides GET /entries and POST /entries with dual auth (JWT or signature).
 * Used by buildApp to mount the guestbook API.
 *
 * @complexity O(1) per route registration
 */
export async function registerEntryRoutes(
  app: FastifyInstance,
  db: GuestbookDb,
  trustClient: TrustClient | null = null
): Promise<void> {
  app.addHook('preHandler', async (request, reply) => {
    await dualAuthHook(app, trustClient, request as FastifyRequest & AuthenticatedRequest, reply);
  });

  app.get('/entries', async () => {
    return db.getAllEntries();
  });

  app.post('/entries', async (request, reply) => {
    const { body } = request.body as { body: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    const authRequest = request as FastifyRequest & AuthenticatedRequest;

    if (authRequest.peer) {
      // Peer-signed request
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
