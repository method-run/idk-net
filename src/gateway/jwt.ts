import jwt from '@fastify/jwt';
import type { FastifyInstance } from 'fastify';

/**
 * JWT payload for authenticated peer requests.
 */
export interface PeerJwtPayload {
  /** Peer's nickname from trust store */
  peer: string;
  /** Formatted public key (ed25519:...) */
  publicKey: string;
  /** Target service name */
  service: string;
}

/**
 * Options for JWT generation.
 */
export interface JwtOptions {
  /** Secret key for signing JWTs */
  secret: string;
  /** Token expiration in seconds */
  expiresInSeconds?: number;
}

// 60 seconds - short-lived to minimize stolen token window.
const DEFAULT_EXPIRES_IN_SECONDS = 60;

/**
 * Register the JWT plugin on a Fastify instance.
 * Enables jwt.sign() for generating tokens.
 *
 * @complexity O(1)
 */
export async function registerJwt(
  app: FastifyInstance,
  options: JwtOptions
): Promise<void> {
  await app.register(jwt, {
    secret: options.secret,
    sign: {
      expiresIn: `${options.expiresInSeconds ?? DEFAULT_EXPIRES_IN_SECONDS}s`,
    },
  });
}

/**
 * Generate a JWT for a peer request to a backend service.
 * The token is short-lived and includes peer identity info.
 *
 * @complexity O(1) - JWT signing is constant time
 */
export function generatePeerJwt(
  app: FastifyInstance,
  payload: PeerJwtPayload
): string {
  return app.jwt.sign(payload);
}

/**
 * Create the Authorization header value for a peer JWT.
 *
 * @complexity O(1)
 */
export function createAuthorizationHeader(token: string): string {
  return `Bearer ${token}`;
}
