import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { randomBytes } from 'crypto';

/**
 * Structured log entry for gateway requests.
 */
export interface RequestLogEntry {
  /** Unique request identifier */
  requestId: string;
  /** HTTP method */
  method: string;
  /** Request path (without query string for privacy) */
  path: string;
  /** Target service name if matched */
  service?: string;
  /** Authenticated peer nickname if available */
  peer?: string;
  /** Whether this was a public endpoint */
  isPublic: boolean;
  /** HTTP status code */
  statusCode: number;
  /** Response time in milliseconds */
  responseTimeMs: number;
}

/**
 * Auth decision log entry.
 */
export interface AuthDecisionLogEntry {
  /** Unique request identifier */
  requestId: string;
  /** Auth decision result */
  decision: 'allowed' | 'denied' | 'skipped';
  /** Reason for the decision */
  reason: string;
  /** Peer nickname if identified (not the full public key) */
  peer?: string;
  /** Target service */
  service?: string;
}

// Extend Fastify types for request ID
declare module 'fastify' {
  interface FastifyRequest {
    /** Unique request identifier for correlation */
    requestId: string;
  }
}

/**
 * Generate a short, unique request ID.
 * Uses 8 bytes of randomness encoded as hex (16 chars).
 *
 * @complexity O(1)
 */
function generateRequestId(): string {
  return randomBytes(8).toString('hex');
}

/**
 * Strip query string from path for logging (may contain sensitive data).
 *
 * @complexity O(n) where n is path length
 */
function stripQueryString(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.substring(0, queryIndex);
}

/**
 * Request logging plugin for the gateway.
 * Adds request IDs and structured logging for all requests.
 *
 * @complexity O(1) per request
 */
const requestLoggerImpl: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // Decorate request with requestId
  fastify.decorateRequest('requestId', '');

  // Generate request ID at the start of each request
  fastify.addHook('onRequest', async (request: FastifyRequest) => {
    request.requestId = generateRequestId();
  });

  // Log the complete request/response at the end
  fastify.addHook('onResponse', async (request: FastifyRequest, reply: FastifyReply) => {
    const entry: RequestLogEntry = {
      requestId: request.requestId,
      method: request.method,
      path: stripQueryString(request.url),
      statusCode: reply.statusCode,
      responseTimeMs: Math.round(reply.elapsedTime),
      isPublic: !request.authenticatedPeer && reply.statusCode < 400,
    };

    if (request.targetService) {
      entry.service = request.targetService.name;
    }

    if (request.authenticatedPeer) {
      entry.peer = request.authenticatedPeer.nickname;
    }

    // Use appropriate log level based on status code
    if (reply.statusCode >= 500) {
      request.log.error({ req: entry }, 'request completed with server error');
    } else if (reply.statusCode >= 400) {
      request.log.warn({ req: entry }, 'request completed with client error');
    } else {
      request.log.info({ req: entry }, 'request completed');
    }
  });
};

/**
 * Log an authentication decision.
 * Call this from auth middleware to record auth outcomes.
 *
 * @complexity O(1)
 */
export function logAuthDecision(
  request: FastifyRequest,
  decision: AuthDecisionLogEntry['decision'],
  reason: string
): void {
  const entry: AuthDecisionLogEntry = {
    requestId: request.requestId,
    decision,
    reason,
  };

  if (request.authenticatedPeer) {
    entry.peer = request.authenticatedPeer.nickname;
  } else if (request.peer) {
    // Peer identified but not yet in authenticatedPeer (still verifying)
    // Truncate public key for logging - show first 12 chars only
    entry.peer = `${request.peer.publicKey.substring(0, 20)}...`;
  }

  if (request.targetService) {
    entry.service = request.targetService.name;
  }

  if (decision === 'denied') {
    request.log.warn({ auth: entry }, 'auth decision: denied');
  } else {
    request.log.debug({ auth: entry }, `auth decision: ${decision}`);
  }
}

/**
 * Request logger plugin wrapped with fastify-plugin.
 *
 * @complexity O(1) per request
 */
export const requestLogger = fp(requestLoggerImpl, {
  name: 'request-logger',
  fastify: '5.x',
});
