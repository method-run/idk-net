import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Readable } from 'node:stream';
import { verifySignature } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import { collectBody } from '../proxy/body.js';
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
 * onRequest hook requiring a valid session, REDIRECTING to / on failure.
 * For browser/SPA-facing routes where the SPA renders the login page.
 *
 * @complexity O(1) per request
 */
export function requireSession(app: FastifyInstance) {
  return async function requireSessionHook(request: FastifyRequest, reply: FastifyReply) {
    if (!authenticateSession(app, request)) {
      return reply.redirect('/');
    }
  };
}

/**
 * onRequest hook requiring a valid session, returning 401 JSON on failure.
 * For API routes consumed by fetch(), where a redirect would be the wrong shape.
 *
 * @complexity O(1) per request
 */
export function requireSessionJson(app: FastifyInstance) {
  return async function requireSessionJsonHook(request: FastifyRequest, reply: FastifyReply) {
    if (!authenticateSession(app, request)) {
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
export function createDualAuthMiddleware(app: FastifyInstance, trustStoreDb: TrustStoreDb) {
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
            rawBody = await collectBody(request.body);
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

      const peer = await trustStoreDb.getPeerByPublicKey(publicKeyHeader);

      if (!peer) {
        return reply.status(403).send({ error: 'Unknown peer' });
      }

      if (peer.status !== 'trusted') {
        return reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
      }

      request.__verifiedPeer = { publicKey: publicKeyHeader, nickname: peer.nickname };
      return;
    }

    // Fall back to JWT cookie auth
    if (!authenticateSession(app, request)) {
      return reply.redirect('/');
    }
  };
}
