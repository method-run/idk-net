/**
 * Request signing and verification for peer-to-peer authentication.
 *
 * This module provides Ed25519-based request signing that proves identity
 * and prevents tampering and replay attacks between IDK-Net nodes.
 *
 * @see README.md for detailed documentation
 * @module
 */

export { hashBody, canonicalJson } from './hash';

export {
  signRequest,
  createSignaturePayload,
  type SignedHeaders,
} from './signing';

export {
  verifySignature,
  validateTimestamp,
  type VerificationResult,
  type TimestampValidation,
} from './verification';

export {
  signatureVerificationPlugin,
  type VerifiedPeer,
} from './fastify-plugin';

export { createSignedClient, type SignedClient } from './client';

// Test utilities (exported for use in other test files)
export {
  createTestIdentity,
  createExpiredSignature,
  createFutureSignature,
  createImpersonationSignature,
  createPathMismatchSignature,
  type TestIdentity,
} from './test-helpers';
