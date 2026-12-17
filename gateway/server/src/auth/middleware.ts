import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Readable } from 'node:stream';
import { nodeSignatureHeaders, verifyNodeRequest } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { collectBodyText } from '../proxy/body.js';
import { RELAY_MAX_REQUEST_BYTES } from '../proxy/relay.js';
import { SESSION_COOKIE } from '../constants.js';

/**
 * Peer identity after Ed25519 signature verification.
 * Attached to the request by dual auth middleware for downstream use.
 * Read by proxy preHandler to inject x-peer-* headers.
 *
 * @complexity N/A (data type)
 */
export interface VerifiedPeer {
  publicKey: string;
  nickname: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    /**
     * `scope` tells a password session ('admin', the default when absent) from a
     * trusted-device session ('device'). The dual-auth middleware accepts both for
     * service traffic. Routes that only you may use check the scope.
     */
    user: { username: string; scope?: 'admin' | 'device'; deviceId?: string };
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    __verifiedPeer?: VerifiedPeer;
  }
}

/**
 * Verify the idk_session cookie and attach the user to the request.
 * The single source of truth for "is this a valid owner session"; callers decide
 * how to reject (redirect vs 401). Returns true on success, false on missing/invalid.
 * Used by requireSession, requireSessionJson, the dual-auth fallback, and the
 * identity routes' open-GET exception.
 *
 * @complexity O(1) per request (JWT verify is constant time)
 */
export function authenticateSession(app: FastifyInstance, request: FastifyRequest): boolean {
  const cookie = request.cookies[SESSION_COOKIE];

  if (!cookie) return false;

  try {
    request.user = app.jwt.verify<{ username: string }>(cookie);
    return true;
  } catch {
    return false;
  }
}

/**
 * Verify the session cookie, and accept only a password session. A trusted device's
 * session is refused, so a lost phone can not change your password, your friends, your
 * services, or your node. Used by every admin route. The device's own actions are on the
 * public door, under /device-rpc.
 *
 * @complexity O(1) per request
 */
export function authenticatePasswordSession(app: FastifyInstance, request: FastifyRequest): boolean {
  return authenticateSession(app, request) && request.user.scope !== 'device';
}

/**
 * Verify the session cookie, as authenticateSession does. For a trusted device's session,
 * also check that the device is still enrolled, so removing a device ends its session at
 * once, not when the cookie runs out. Used where device sessions reach your services: the
 * service proxies and the service door.
 *
 * @complexity O(1) per request, plus one database read for a device session
 */
export async function authenticateLiveSession(
  app: FastifyInstance,
  request: FastifyRequest,
  trustedDevicesDb: Pick<TrustedDevicesDb, 'isActive'>,
): Promise<boolean> {
  if (!authenticateSession(app, request)) return false;
  if (request.user.scope !== 'device') return true;

  const deviceId = request.user.deviceId;

  if (!deviceId) return false;

  try {
    return await trustedDevicesDb.isActive(deviceId);
  } catch {
    return false;
  }
}

/**
 * onRequest hook requiring a password session, REDIRECTING to / on failure.
 * For browser/SPA-facing routes where the SPA renders the login page.
 *
 * @complexity O(1) per request
 */
export function requireSession(app: FastifyInstance) {
  return async function requireSessionHook(request: FastifyRequest, reply: FastifyReply) {
    if (!authenticatePasswordSession(app, request)) {
      return reply.redirect('/');
    }
  };
}

/**
 * onRequest hook requiring a password session, returning 401 JSON on failure.
 * For admin API routes consumed by fetch(), where a redirect would be the wrong shape.
 *
 * @complexity O(1) per request
 */
export function requireSessionJson(app: FastifyInstance) {
  return async function requireSessionJsonHook(request: FastifyRequest, reply: FastifyReply) {
    if (!authenticatePasswordSession(app, request)) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  };
}

/**
 * Create a preHandler hook that accepts Ed25519 peer signatures OR JWT cookies.
 * Peer signatures are verified against the trust store; JWT cookies are verified
 * as session tokens. Used on proxy routes where both peers and local users need access.
 *
 * @complexity O(n) where n is body length (for signature verification)
 */
export function createDualAuthMiddleware(
  app: FastifyInstance,
  trustStoreDb: TrustStoreDb,
  trustedDevicesDb: Pick<TrustedDevicesDb, 'isActive'>,
) {
  return async function dualAuthMiddleware(request: FastifyRequest, reply: FastifyReply) {
    const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
    const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;

    // Try peer signature auth if headers are present
    if (signatureHeader && publicKeyHeader) {
      let rawBody: string | null = null;

      if (request.body !== undefined && request.body !== null) {
        if (typeof request.body === 'string') {
          rawBody = request.body;
        } else if (request.body instanceof Readable) {
          // @fastify/http-proxy sets body to the raw stream — consume it
          try {
            rawBody = await collectBodyText(request.body, RELAY_MAX_REQUEST_BYTES);
          } catch {
            return reply.status(413).send({ error: 'Request body too large' });
          }

          // Replace consumed stream with parsed object so reply-from
          // can re-serialize it without double-encoding
          try {
            request.body = JSON.parse(rawBody);
          } catch {
            request.body = rawBody;
          }
        } else {
          rawBody = JSON.stringify(request.body);
        }
      }

      // A friend's request carries two signatures; the ML-DSA-87 key comes from their card.
      // An unknown key has none on file, so its request fails here as unsigned.
      const peer = await trustStoreDb.getPeerByPublicKey(publicKeyHeader);
      const result = await verifyNodeRequest(
        request.method,
        request.url,
        rawBody,
        nodeSignatureHeaders(request.headers),
        {
          ed25519PublicKey: publicKeyHeader,
          mldsaPublicKey: peer?.mldsaPublicKey ?? null,
        },
      );

      if (!result.valid || !peer) {
        return reply
          .status(401)
          .send({ error: 'Invalid signature', reason: result.valid ? 'unknown_peer' : result.reason });
      }

      if (peer.status !== 'trusted') {
        return reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
      }

      request.__verifiedPeer = { publicKey: publicKeyHeader, nickname: peer.nickname };
      return;
    }

    // Fall back to the session cookie: a password session, or a trusted device that is still enrolled.
    if (!(await authenticateLiveSession(app, request, trustedDevicesDb))) {
      return reply.redirect('/');
    }
  };
}
