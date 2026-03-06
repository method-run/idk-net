import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Readable } from 'node:stream';
import { verifySignature } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';

// Cookie name for the session JWT token.
const SESSION_COOKIE = 'idk_session';

export interface VerifiedPeer {
  publicKey: string;
  nickname: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    __verifiedPeer?: VerifiedPeer;
  }
}

/**
 * Create an onRequest hook that verifies the idk_session cookie.
 * Redirects unauthenticated requests to / (SPA handles login rendering).
 * Used on proxy routes to protect downstream services.
 *
 * @complexity O(1) per request (JWT verify is constant time)
 */
export function createAuthMiddleware(app: FastifyInstance) {
  return async function authMiddleware(request: FastifyRequest, reply: FastifyReply) {
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.redirect('/');
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      (request as any).user = decoded;
    } catch {
      return reply.redirect('/');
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
          const chunks: Buffer[] = [];

          for await (const chunk of request.body) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }

          rawBody = Buffer.concat(chunks).toString('utf-8');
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
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.redirect('/');
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      (request as any).user = decoded;
    } catch {
      return reply.redirect('/');
    }
  };
}
