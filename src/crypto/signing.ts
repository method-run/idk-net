import * as ed from '@noble/ed25519';
import { hashBody } from './hash';

/** Ed25519 private keys are 64 bytes (seed + public key); we need just the seed for signing. */
const ED25519_SEED_SIZE = 32;

/**
 * HTTP headers added to signed requests.
 */
export interface SignedHeaders {
  'X-IDK-Signature': string;
  'X-IDK-PublicKey': string;
}

/**
 * Create the canonical string payload that gets signed.
 * Includes timestamp, method, path, and body hash to protect against
 * replay, cross-method, cross-endpoint, and tampering attacks.
 *
 * @example createSignaturePayload(1704067200, 'POST', '/guestbook', 'abc...') // "1704067200:POST:/guestbook:abc..."
 * @complexity O(1)
 */
export function createSignaturePayload(
  timestamp: number,
  method: string,
  path: string,
  bodyHash: string
): string {
  return `${timestamp}:${method.toUpperCase()}:${path}:${bodyHash}`;
}

/**
 * Sign an outbound HTTP request with Ed25519.
 * Returns headers to attach to the request for server-side verification.
 * Used by clients making authenticated inter-node API calls.
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing ops
 */
export async function signRequest(
  method: string,
  path: string,
  body: string | null,
  privateKey: Uint8Array,
  publicKey: string,
  timestamp?: number
): Promise<SignedHeaders> {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const bodyHash = hashBody(body);
  const payload = createSignaturePayload(ts, method, path, bodyHash);
  const payloadBytes = new TextEncoder().encode(payload);
  const seed = privateKey.slice(0, ED25519_SEED_SIZE);
  const signature = await ed.signAsync(payloadBytes, seed);
  const signatureBase64 = Buffer.from(signature).toString('base64');

  return {
    'X-IDK-Signature': `${ts}:${signatureBase64}`,
    'X-IDK-PublicKey': publicKey,
  };
}
