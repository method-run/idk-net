import * as ed from '@noble/ed25519';
import { hashBody } from './hash';
import { createSignaturePayload } from './signing';
import { parsePublicKey } from '@/identity/keys';

/** Default time window for signature validity (5 minutes) */
const DEFAULT_TIME_WINDOW_SECONDS = 300;

/** Maximum allowed clock skew into the future (1 minute) */
const MAX_FUTURE_SECONDS = 60;

// Ed25519 signatures are always 64 bytes.
const ED25519_SIGNATURE_SIZE = 64;

/**
 * Result of timestamp validation.
 */
export interface TimestampValidation {
  valid: boolean;
  reason?: 'expired' | 'future' | 'invalid_format';
}

/**
 * Validate that a signature timestamp is within the acceptable window.
 * Prevents replay attacks by rejecting old signatures and rejects future
 * timestamps to prevent pre-signed attack payloads.
 *
 * @complexity O(1)
 */
export function validateTimestamp(
  timestamp: number,
  windowSeconds: number = DEFAULT_TIME_WINDOW_SECONDS
): TimestampValidation {
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return { valid: false, reason: 'invalid_format' };
  }

  const now = Math.floor(Date.now() / 1000);
  const age = now - timestamp;

  // Reject timestamps too far in the future
  if (age < -MAX_FUTURE_SECONDS) {
    return { valid: false, reason: 'future' };
  }

  // Reject timestamps too old
  if (age > windowSeconds) {
    return { valid: false, reason: 'expired' };
  }

  return { valid: true };
}

/**
 * Result of signature verification.
 */
export interface VerificationResult {
  valid: boolean;
  timestamp?: number;
  reason?:
    | 'missing_header'
    | 'invalid_format'
    | 'signature_invalid'
    | 'timestamp_expired'
    | 'timestamp_future'
    | 'unknown_key_format';
}

/**
 * Verify a request signature.
 * Core authentication for inter-node communication - proves the request
 * came from someone controlling the private key matching the claimed public key.
 *
 * @complexity O(n) where n is body length, plus Ed25519 verification ops
 */
export async function verifySignature(
  method: string,
  path: string,
  body: string | null,
  signatureHeader: string | undefined,
  publicKeyHeader: string | undefined,
  timeWindowSeconds: number = DEFAULT_TIME_WINDOW_SECONDS
): Promise<VerificationResult> {
  if (!signatureHeader) {
    return { valid: false, reason: 'missing_header' };
  }

  if (!publicKeyHeader) {
    return { valid: false, reason: 'missing_header' };
  }

  // Signature header format: "<timestamp>:<base64-signature>"
  const colonIndex = signatureHeader.indexOf(':');

  if (colonIndex === -1) {
    return { valid: false, reason: 'invalid_format' };
  }

  const timestampStr = signatureHeader.slice(0, colonIndex);
  const signatureBase64 = signatureHeader.slice(colonIndex + 1);
  const timestamp = parseInt(timestampStr, 10);

  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return { valid: false, reason: 'invalid_format' };
  }

  const timestampResult = validateTimestamp(timestamp, timeWindowSeconds);

  if (!timestampResult.valid) {
    if (timestampResult.reason === 'expired') {
      return { valid: false, reason: 'timestamp_expired' };
    }

    if (timestampResult.reason === 'future') {
      return { valid: false, reason: 'timestamp_future' };
    }

    return { valid: false, reason: 'invalid_format' };
  }

  let publicKey: Uint8Array;

  try {
    publicKey = parsePublicKey(publicKeyHeader);
  } catch {
    return { valid: false, reason: 'unknown_key_format' };
  }

  let signature: Uint8Array;

  try {
    signature = new Uint8Array(Buffer.from(signatureBase64, 'base64'));

    if (signature.length !== ED25519_SIGNATURE_SIZE) {
      return { valid: false, reason: 'invalid_format' };
    }
  } catch {
    return { valid: false, reason: 'invalid_format' };
  }

  const bodyHash = hashBody(body);
  const payload = createSignaturePayload(timestamp, method, path, bodyHash);
  const payloadBytes = new TextEncoder().encode(payload);

  try {
    const isValid = await ed.verifyAsync(signature, payloadBytes, publicKey);

    if (!isValid) {
      return { valid: false, reason: 'signature_invalid' };
    }
  } catch {
    return { valid: false, reason: 'signature_invalid' };
  }

  return { valid: true, timestamp };
}
