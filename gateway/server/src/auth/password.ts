import argon2 from 'argon2';

// argon2id recommended by OWASP for password storage.
// Consider alternatives if compliance requires a different algorithm.
const HASH_TYPE = argon2.argon2id;

/**
 * Hash a plaintext password using argon2id.
 * Protects stored credentials against offline brute-force attacks.
 * Used by /auth/setup and (future) password change endpoints.
 *
 * @complexity O(n) where n is argon2 time cost parameter
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: HASH_TYPE });
}

/**
 * Verify a plaintext password against an argon2id hash.
 * Performs constant-time comparison to prevent timing attacks.
 * Used by /auth/login to validate credentials.
 *
 * @complexity O(n) where n is argon2 time cost parameter
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return argon2.verify(hash, password);
}
