import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { verifySignature } from './verification';

/**
 * Verified peer information added to requests after signature verification.
 */
export interface VerifiedPeer {
  /** Formatted public key (ed25519:...) */
  publicKey: string;
  /** Unix timestamp when the request was signed */
  timestamp: number;
}

/**
 * Route-level configuration for signature verification.
 */
export interface SignatureVerificationConfig {
  /** Skip signature verification for this route */
  skipSignatureVerification?: boolean;
}

/**
 * Plugin options.
 */
export interface SignatureVerificationPluginOptions {
  /** Time window in seconds for signature validity */
  timeWindowSeconds?: number;
}

// 5 minutes - balances clock skew tolerance against replay attack window.
const DEFAULT_TIME_WINDOW_SECONDS = 300;

// Maps verification failure reasons to HTTP error responses.
const ERROR_MAP: Record<string, { code: string; message: string }> = {
  missing_header: {
    code: 'missing_signature',
    message: 'Missing signature or public key header',
  },
  invalid_format: {
    code: 'invalid_signature_format',
    message: 'Invalid signature format',
  },
  signature_invalid: {
    code: 'signature_invalid',
    message: 'Signature verification failed',
  },
  timestamp_expired: {
    code: 'signature_expired',
    message: 'Signature has expired',
  },
  timestamp_future: {
    code: 'signature_future',
    message: 'Signature timestamp is in the future',
  },
  unknown_key_format: {
    code: 'invalid_public_key',
    message: 'Invalid public key format',
  },
};

const DEFAULT_ERROR = {
  code: 'verification_failed',
  message: 'Signature verification failed',
};

// Extend Fastify types
declare module 'fastify' {
  interface FastifyRequest {
    /** Verified peer information (only present after successful verification) */
    peer?: VerifiedPeer;
  }

  interface FastifyContextConfig {
    /** Skip signature verification for this route */
    skipSignatureVerification?: boolean;
  }
}

/**
 * Verify Ed25519 signatures on incoming requests via preHandler hook.
 * Protects all routes by default; opt out with `config.skipSignatureVerification`.
 * Sets `request.peer` with verified identity on success, returns 401 on failure.
 *
 * @complexity O(1) per request (signature verification is constant time)
 */
const signatureVerificationPluginImpl: FastifyPluginAsync<
  SignatureVerificationPluginOptions
> = async (fastify: FastifyInstance, options: SignatureVerificationPluginOptions) => {
  const timeWindowSeconds = options.timeWindowSeconds ?? DEFAULT_TIME_WINDOW_SECONDS;

  // Add request decorator
  fastify.decorateRequest('peer', undefined);

  // Add preHandler hook for all routes
  fastify.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    // Check if this route skips verification
    const config = request.routeOptions.config as SignatureVerificationConfig | undefined;

    if (config?.skipSignatureVerification) {
      return;
    }

    const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
    const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;

    // Get request body as string
    let body: string | null = null;

    if (request.body !== undefined && request.body !== null) {
      if (typeof request.body === 'string') {
        body = request.body;
      } else {
        body = JSON.stringify(request.body);
      }
    }

    const result = await verifySignature(
      request.method,
      request.url,
      body,
      signatureHeader,
      publicKeyHeader,
      timeWindowSeconds
    );

    if (!result.valid) {
      const error = ERROR_MAP[result.reason!] ?? DEFAULT_ERROR;

      return reply.status(401).send({ error: error.code, message: error.message });
    }

    // Attach verified peer info to request
    request.peer = {
      publicKey: publicKeyHeader!,
      timestamp: result.timestamp!,
    };
  });
};

/**
 * Signature verification plugin wrapped with fastify-plugin for encapsulation.
 *
 * @complexity O(1) per request
 */
export const signatureVerificationPlugin = fp(signatureVerificationPluginImpl, {
  name: 'signature-verification',
  fastify: '5.x',
});
