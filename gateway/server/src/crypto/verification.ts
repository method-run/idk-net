import { createHash } from 'node:crypto';
import * as ed from '@noble/ed25519';
import { hashBody } from './hash.js';
import { createSignaturePayload } from './signing.js';
import { parsePublicKey } from './keys.js';
import { mldsaVerify } from './node-code.js';
import { createReplayGuard, type ReplayGuard } from './replay-guard.js';

// Default time window for signature validity (5 minutes).
const DEFAULT_TIME_WINDOW_SECONDS = 300;

// Maximum allowed clock skew into the future (1 minute).
const MAX_FUTURE_SECONDS = 60;

// Ed25519 signatures are always 64 bytes.
const ED25519_SIGNATURE_SIZE = 64;

// Module-level replay guard — shared across all verification calls.
const defaultReplayGuard = createReplayGuard();

// A signature timestamp is whole seconds, digits only. parseInt alone would read "0170…"
// and "170…x" as the same time, and a replay could pass as a new request.
const TIMESTAMP_PATTERN = /^\d{1,15}$/;

// Read the "<timestamp>:<base64>" form of a signature header, or null when it is not one.
function splitSignatureHeader(header: string): { timestamp: number; signatureBase64: string } | null {
  const colonIndex = header.indexOf(':');

  if (colonIndex === -1) return null;

  const timestampStr = header.slice(0, colonIndex);

  if (!TIMESTAMP_PATTERN.test(timestampStr)) return null;

  return { timestamp: Number(timestampStr), signatureBase64: header.slice(colonIndex + 1) };
}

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
  windowSeconds: number = DEFAULT_TIME_WINDOW_SECONDS,
): TimestampValidation {
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return { valid: false, reason: 'invalid_format' };
  }

  const now = Math.floor(Date.now() / 1000);
  const age = now - timestamp;

  if (age < -MAX_FUTURE_SECONDS) {
    return { valid: false, reason: 'future' };
  }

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
    | 'unknown_key_format'
    | 'replayed';
}

/**
 * Verify an Ed25519 request signature and its time window. It does not check for a
 * replay: verifyNodeRequest does that, keyed on the ML-DSA-87 signature.
 * Proves the request came from someone holding the private key for the claimed public key.
 *
 * @complexity O(n) where n is body length, plus Ed25519 verification ops
 */
export async function verifySignature(
  method: string,
  path: string,
  body: string | Buffer | null,
  signatureHeader: string | undefined,
  publicKeyHeader: string | undefined,
  timeWindowSeconds: number = DEFAULT_TIME_WINDOW_SECONDS,
): Promise<VerificationResult> {
  if (!signatureHeader || !publicKeyHeader) {
    return { valid: false, reason: 'missing_header' };
  }

  const parts = splitSignatureHeader(signatureHeader);

  if (!parts) {
    return { valid: false, reason: 'invalid_format' };
  }

  // Parse public key early to fail fast on format errors.
  let publicKey: Uint8Array;

  try {
    publicKey = parsePublicKey(publicKeyHeader);
  } catch {
    return { valid: false, reason: 'unknown_key_format' };
  }

  const { timestamp, signatureBase64 } = parts;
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

  const signature = new Uint8Array(Buffer.from(signatureBase64, 'base64'));

  if (signature.length !== ED25519_SIGNATURE_SIZE) {
    return { valid: false, reason: 'invalid_format' };
  }

  const bodyHash = hashBody(body);
  const payload = createSignaturePayload(timestamp, method, path, bodyHash);
  const payloadBytes = new TextEncoder().encode(payload);

  try {
    if (!(await ed.verifyAsync(signature, payloadBytes, publicKey))) {
      return { valid: false, reason: 'signature_invalid' };
    }
  } catch {
    return { valid: false, reason: 'signature_invalid' };
  }

  return { valid: true, timestamp };
}

/** The headers of a signed node-to-node request, as the door read them. */
export interface NodeSignatureHeaders {
  signature: string | undefined;
  pqSignature: string | undefined;
}

/**
 * Check a node-to-node request: the Ed25519 signature (time window), the ML-DSA-87
 * signature over the same string with the same timestamp, and the replay guard. Both
 * signatures must pass. Used by every door route that a friend's node calls.
 *
 * @complexity O(n) where n is body length, plus one Ed25519 and one ML-DSA-87 verification
 */
export async function verifyNodeRequest(
  method: string,
  path: string,
  body: string | Buffer | null,
  headers: NodeSignatureHeaders,
  keys: { ed25519PublicKey: string; mldsaPublicKey: string | null },
  replayGuard: ReplayGuard = defaultReplayGuard,
): Promise<VerificationResult> {
  if (!headers.pqSignature || !keys.mldsaPublicKey) return { valid: false, reason: 'missing_header' };

  const pq = splitSignatureHeader(headers.pqSignature);

  if (!pq) return { valid: false, reason: 'invalid_format' };

  const pqSignature = Buffer.from(pq.signatureBase64, 'base64');

  // Key the guard on the ML-DSA-87 signature bytes. Node signs ML-DSA with fresh
  // randomness, so two identical requests in one second get two keys (Ed25519 is
  // deterministic and would give one). ML-DSA is strongly unforgeable, so a seen
  // signature can not be turned into a second valid one. The decoded bytes, not the
  // header text, so a re-encoded copy of the same signature is the same key.
  const replayKey = `${pq.timestamp}:${createHash('sha256').update(pqSignature).digest('base64')}`;

  // Claim it synchronously, BEFORE the async checks below. Reserving (rather than
  // check-now-record-later) closes a race in which N concurrent copies of one request
  // each pass a separate duplicate check. A failed check releases the claim, so an
  // invalid request does not block a valid one.
  if (!replayGuard.reserve(replayKey)) return { valid: false, reason: 'replayed' };

  const fail = (result: VerificationResult): VerificationResult => {
    replayGuard.remove(replayKey);
    return result;
  };

  const result = await verifySignature(method, path, body, headers.signature, keys.ed25519PublicKey);

  if (!result.valid) return fail(result);
  if (pq.timestamp !== result.timestamp) return fail({ valid: false, reason: 'invalid_format' });

  const payload = createSignaturePayload(pq.timestamp, method, path, hashBody(body));

  if (!mldsaVerify(new TextEncoder().encode(payload), pqSignature, keys.mldsaPublicKey)) {
    return fail({ valid: false, reason: 'signature_invalid' });
  }

  return result;
}

/**
 * Read the two signature headers from a request.
 *
 * @complexity O(1)
 */
export function nodeSignatureHeaders(headers: Record<string, string | string[] | undefined>): NodeSignatureHeaders {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return { signature: one(headers['x-idk-signature']), pqSignature: one(headers['x-idk-signature-pq']) };
}
