import { generateKeyPair, formatPublicKey } from '@/identity/keys';
import { signRequest, SignedHeaders } from './signing';

/**
 * Test identity with both raw and formatted keys.
 */
export interface TestIdentity {
  /** Raw Ed25519 private key (64 bytes) */
  privateKey: Uint8Array;
  /** Raw Ed25519 public key (32 bytes) */
  publicKeyRaw: Uint8Array;
  /** Formatted public key string ("ed25519:...") */
  publicKey: string;
}

/**
 * Create a throwaway identity for testing.
 * Generates a complete key pair with both raw and formatted keys.
 *
 * @complexity O(1) plus Ed25519 key generation
 */
export async function createTestIdentity(): Promise<TestIdentity> {
  const { privateKey, publicKey: publicKeyRaw } = await generateKeyPair();
  const publicKey = formatPublicKey(publicKeyRaw);

  return {
    privateKey,
    publicKeyRaw,
    publicKey,
  };
}

/**
 * Create a signature with an expired timestamp.
 * Used to test replay attack prevention.
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing
 */
export async function createExpiredSignature(
  method: string,
  path: string,
  body: string | null,
  identity: TestIdentity,
  secondsAgo: number = 600
): Promise<SignedHeaders> {
  const expiredTimestamp = Math.floor(Date.now() / 1000) - secondsAgo;

  return signRequest(
    method,
    path,
    body,
    identity.privateKey,
    identity.publicKey,
    expiredTimestamp
  );
}

/**
 * Create a signature with a future timestamp.
 * Used to test rejection of pre-signed attack payloads.
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing
 */
export async function createFutureSignature(
  method: string,
  path: string,
  body: string | null,
  identity: TestIdentity,
  secondsAhead: number = 120
): Promise<SignedHeaders> {
  const futureTimestamp = Math.floor(Date.now() / 1000) + secondsAhead;

  return signRequest(
    method,
    path,
    body,
    identity.privateKey,
    identity.publicKey,
    futureTimestamp
  );
}

/**
 * Create a signature with one key but claim a different public key in headers.
 * Used to test impersonation attack prevention.
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing
 */
export async function createImpersonationSignature(
  method: string,
  path: string,
  body: string | null,
  signingIdentity: TestIdentity,
  claimedPublicKey: string
): Promise<SignedHeaders> {
  const headers = await signRequest(
    method,
    path,
    body,
    signingIdentity.privateKey,
    signingIdentity.publicKey
  );

  // Replace the public key header with the claimed one
  return {
    ...headers,
    'X-IDK-PublicKey': claimedPublicKey,
  };
}

/**
 * Create a signature for one path to be used against a different path.
 * Used to test path tampering prevention.
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing
 */
export async function createPathMismatchSignature(
  signedMethod: string,
  signedPath: string,
  body: string | null,
  identity: TestIdentity
): Promise<SignedHeaders> {
  return signRequest(
    signedMethod,
    signedPath,
    body,
    identity.privateKey,
    identity.publicKey
  );
}

/**
 * Signed test request data ready for injection.
 */
export interface SignedTestRequest {
  headers: Record<string, string>;
  body: string | null;
}

/**
 * Create a signed request for test injection.
 * Returns headers and body ready to pass to Fastify's inject().
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing
 */
export async function signTestRequest(
  method: string,
  path: string,
  body: string | null,
  identity: TestIdentity
): Promise<SignedTestRequest> {
  const signedHeaders = await signRequest(
    method,
    path,
    body,
    identity.privateKey,
    identity.publicKey
  );

  return {
    headers: {
      'x-idk-signature': signedHeaders['X-IDK-Signature'],
      'x-idk-publickey': signedHeaders['X-IDK-PublicKey'],
    },
    body,
  };
}
