import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

// Hash domains are 8 hex characters (first 8 of SHA-256 of public key).
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

// Gateway port inside the Docker network. Peer requests go through the gateway
// (DNS resolves .idknet to the gateway), which routes to the local service.
const GATEWAY_PORT = 8080;

// The gateway gives up on a friend's node after 5 s to connect and 30 s to answer.
// This backstop only stops a stuck gateway call from holding the request open.
const PEER_CALL_TIMEOUT_MS = 35_000;

// The gateway's plain HTTP port on the Docker network. Its /internal/* routes give the
// friends list and the node's name to services here, on the road and at home alike.
const DEFAULT_GATEWAY_URL = 'http://gateway:8080';

// The gateway answers its internal routes at once; a slow answer means it is stuck.
const GATEWAY_CALL_TIMEOUT_MS = 5_000;

/**
 * Database adapter for guestbook entry storage.
 * Abstracts Drizzle ORM queries behind a testable interface.
 * Implemented by createGuestbookDb, mocked in tests.
 *
 * @complexity N/A (interface)
 */
export interface GuestbookDb {
  getAllEntries(): Promise<
    Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>
  >;
  createEntry(
    author: string,
    body: string,
    source: string,
    peerPublicKey: string | null,
  ): Promise<{
    id: string;
    author: string;
    body: string;
    source: string;
    peerPublicKey: string | null;
    createdAt: Date;
  }>;
}

interface AuthenticatedRequest {
  user?: { username: string };
  peer?: { publicKey: string; nickname: string };
}

/**
 * Decode the friend's name from `x-peer-nickname`. The gateway percent-encodes it, because a
 * header value must be ASCII and a name can hold an emoji. A value that does not decode is
 * kept as it came, so a bad name never blocks a friend's entry.
 *
 * @complexity O(n) where n is the name length
 */
function decodePeerNickname(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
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
  reply: FastifyReply,
): Promise<void> {
  // Check for gateway-forwarded peer identity headers
  const peerPublicKey = request.headers['x-peer-publickey'] as string | undefined;
  const peerNickname = request.headers['x-peer-nickname'] as string | undefined;

  if (peerPublicKey && peerNickname) {
    request.peer = { publicKey: peerPublicKey, nickname: decodePeerNickname(peerNickname) };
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

// Minimum interval between posts from the same author.
const RATE_LIMIT_MS = 2000;

// Evict stale entries when the map exceeds this size.
const RATE_LIMIT_MAX_ENTRIES = 10_000;

const lastPostByAuthor = new Map<string, number>();

/**
 * Remove expired entries from the rate limit map to prevent unbounded growth.
 * Called when the map exceeds RATE_LIMIT_MAX_ENTRIES.
 *
 * @complexity O(n) where n is map size
 */
function _evictStaleEntries(): void {
  const now = Date.now();

  for (const [key, timestamp] of lastPostByAuthor) {
    if (now - timestamp >= RATE_LIMIT_MS) {
      lastPostByAuthor.delete(key);
    }
  }
}

/**
 * Check whether an author is allowed to post based on time since last post.
 * Prevents spam by enforcing a minimum interval between posts per author.
 * Used by POST /entries handler before creating entries.
 *
 * @complexity O(1) amortized, O(n) during eviction
 */
function _checkRateLimit(authorId: string): boolean {
  if (lastPostByAuthor.size > RATE_LIMIT_MAX_ENTRIES) {
    _evictStaleEntries();
  }

  const now = Date.now();
  const last = lastPostByAuthor.get(authorId);

  if (last && now - last < RATE_LIMIT_MS) {
    return false;
  }

  lastPostByAuthor.set(authorId, now);
  return true;
}

/**
 * Read JSON from one of the gateway's /internal/* routes, or null when the gateway fails.
 * Lets the guestbook show friends and the node's name without the admin door.
 * Used by GET /friends and GET /node.
 *
 * @complexity O(n) where n is response size, plus the round trip
 */
async function _fetchGatewayJson<T>(gatewayUrl: string, path: string): Promise<T | null> {
  try {
    const response = await fetch(`${gatewayUrl}${path}`, { signal: AbortSignal.timeout(GATEWAY_CALL_TIMEOUT_MS) });

    if (!response.ok) return null;

    return (await response.json()) as T;
  } catch {
    return null;
  }
}

// Implementation details exposed for unit testing.
export const _test = { checkRateLimit: _checkRateLimit, resetRateLimits: () => lastPostByAuthor.clear() };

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
  /** The gateway's address on the Docker network. Tests point it at a stand-in. */
  gatewayUrl: string = DEFAULT_GATEWAY_URL,
): Promise<void> {
  app.addHook('preHandler', async (request, reply) => {
    await authHook(app, request as FastifyRequest & AuthenticatedRequest, reply);
  });

  // Only the owner sees who their friends are, and only the owner acts as the node
  // toward a friend. A friend's request carries x-peer-* headers and no session.
  const ownerOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(request as FastifyRequest & AuthenticatedRequest).user) {
      return reply.status(403).send({ error: 'Only the owner can do this' });
    }
  };

  app.get('/friends', { preHandler: ownerOnly }, async (_request, reply) => {
    const peers = await _fetchGatewayJson<Array<{ nickname: string; hashDomain: string }>>(
      gatewayUrl,
      '/internal/peers',
    );

    if (!peers) {
      return reply.status(502).send({ error: 'Failed to read the friends list' });
    }

    return peers.map(({ nickname, hashDomain }) => ({ nickname, hashDomain }));
  });

  app.get('/node', { preHandler: ownerOnly }, async (_request, reply) => {
    const identity = await _fetchGatewayJson<{ nickname: string }>(gatewayUrl, '/internal/identity');

    if (!identity) {
      return reply.status(502).send({ error: 'Failed to read the node name' });
    }

    return { nickname: identity.nickname };
  });

  app.get('/entries', async () => {
    return db.getAllEntries();
  });

  app.get('/entries/peer/:hashDomain', { preHandler: ownerOnly }, async (request, reply) => {
    const { hashDomain } = request.params as { hashDomain: string };

    if (!peerGuestbookUrlOverride && !HASH_DOMAIN_PATTERN.test(hashDomain)) {
      return reply.status(400).send({ error: 'Invalid hashDomain format' });
    }

    const peerUrl = peerGuestbookUrlOverride || `http://guestbook.${hashDomain}.idknet:${GATEWAY_PORT}`;

    try {
      const peerResponse = await fetch(`${peerUrl}/entries`, { signal: AbortSignal.timeout(PEER_CALL_TIMEOUT_MS) });
      const peerBody = await peerResponse.text();
      reply.status(peerResponse.status);
      reply.header('Content-Type', 'application/json');
      return reply.send(peerBody);
    } catch {
      return reply.status(502).send({ error: 'Failed to reach peer guestbook' });
    }
  });

  app.post('/entries', async (request, reply) => {
    const { body, targetDomain } = request.body as { body: string; targetDomain?: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    const authRequest = request as FastifyRequest & AuthenticatedRequest;
    const authorId = authRequest.peer?.publicKey || authRequest.user?.username;

    if (authorId && !_checkRateLimit(authorId)) {
      return reply.status(429).send({ error: 'Too many requests' });
    }

    // Forward to peer's guestbook if targetDomain is specified
    if (targetDomain) {
      if (!authRequest.user) {
        return reply.status(403).send({ error: 'Only the owner can do this' });
      }

      if (!peerGuestbookUrlOverride && !HASH_DOMAIN_PATTERN.test(targetDomain)) {
        return reply.status(400).send({ error: 'Invalid targetDomain format' });
      }

      const peerUrl = peerGuestbookUrlOverride || `http://guestbook.${targetDomain}.idknet:${GATEWAY_PORT}`;

      try {
        const peerResponse = await fetch(`${peerUrl}/entries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body }),
          signal: AbortSignal.timeout(PEER_CALL_TIMEOUT_MS),
        });

        const peerBody = await peerResponse.text();
        reply.status(peerResponse.status);
        reply.header('Content-Type', 'application/json');
        return reply.send(peerBody);
      } catch {
        return reply.status(502).send({ error: 'Failed to reach peer guestbook' });
      }
    }

    if (authRequest.peer) {
      // Peer request (identity forwarded by gateway)
      const entry = await db.createEntry(authRequest.peer.nickname, body, 'peer', authRequest.peer.publicKey);
      return reply.status(201).send(entry);
    }

    // Local user request
    const { username } = authRequest.user!;
    const entry = await db.createEntry(username, body, 'local', null);
    return reply.status(201).send(entry);
  });
}
