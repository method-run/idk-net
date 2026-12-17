import * as ed from '@noble/ed25519';
import { hashBody } from './hash.js';
import { mldsaSign } from './node-code.js';

// Ed25519 private keys are 64 bytes (seed + public key); we need just the seed for signing.
const ED25519_SEED_SIZE = 32;

/**
 * HTTP headers added to signed requests.
 */
export interface SignedHeaders {
  'X-IDK-Signature': string;
  'X-IDK-PublicKey': string;
  /** The ML-DSA-87 signature over the same string, with the same timestamp (about 6.2 KB). */
  'X-IDK-Signature-PQ': string;
}

/** The node's keys that sign a request. */
export interface NodeSigningKeys {
  /** 64 bytes: the Ed25519 seed and the public key. */
  ed25519PrivateKey: Uint8Array;
  /** `ed25519:` and base64. */
  ed25519PublicKey: string;
  /** PKCS#8 DER. */
  mldsaPrivateKeyDer: Uint8Array;
}

/**
 * Create the canonical string payload that gets signed.
 * Includes timestamp, method, path, and body hash to protect against
 * replay, cross-method, cross-endpoint, and tampering attacks.
 *
 * @complexity O(1)
 */
export function createSignaturePayload(timestamp: number, method: string, path: string, bodyHash: string): string {
  return `${timestamp}:${method.toUpperCase()}:${path}:${bodyHash}`;
}

/**
 * Sign an outbound HTTP request with both node keys: Ed25519 and ML-DSA-87.
 * A friend's door needs both, so a quantum computer that breaks Ed25519 is not enough.
 * Used by clients making authenticated inter-node API calls.
 *
 * @complexity O(n) where n is body length, plus one Ed25519 and one ML-DSA-87 signature
 */
export async function signRequest(
  method: string,
  path: string,
  body: string | Buffer | null,
  keys: NodeSigningKeys,
  timestamp?: number,
): Promise<SignedHeaders> {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const bodyHash = hashBody(body);
  const payload = createSignaturePayload(ts, method, path, bodyHash);
  const payloadBytes = new TextEncoder().encode(payload);
  const seed = keys.ed25519PrivateKey.slice(0, ED25519_SEED_SIZE);
  const signature = await ed.signAsync(payloadBytes, seed);
  const pqSignature = mldsaSign(payloadBytes, keys.mldsaPrivateKeyDer);

  return {
    'X-IDK-Signature': `${ts}:${Buffer.from(signature).toString('base64')}`,
    'X-IDK-PublicKey': keys.ed25519PublicKey,
    'X-IDK-Signature-PQ': `${ts}:${pqSignature.toString('base64')}`,
  };
}
