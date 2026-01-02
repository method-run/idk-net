import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

// Fixed salt ensures consistent key derivation across restarts.
const SALT = 'idk-net-identity-v1';
// AES-256 requires 256-bit (32-byte) keys.
const KEY_LENGTH = 32;
// GCM recommends 96-bit (12-byte) IVs for optimal security.
const IV_LENGTH = 12;
// GCM authentication tag - 128 bits is the maximum and recommended size.
const AUTH_TAG_LENGTH = 16;

/**
 * Derive an encryption key from a server secret.
 */
function deriveKey(secret: string): Buffer {
  return scryptSync(secret, SALT, KEY_LENGTH);
}

export interface EncryptedData {
  encrypted: string; // Base64 encoded ciphertext + auth tag
  iv: string; // Base64 encoded IV
}

/**
 * Encrypt a private key for secure database storage.
 * Uses AES-256-GCM with random IV - ensures encrypted output differs each time.
 * @complexity O(scryptSync + aes) - scrypt is intentionally slow for key derivation
 */
export function encryptPrivateKey(privateKey: Uint8Array, secret: string): EncryptedData {
  const key = deriveKey(secret);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(privateKey), cipher.final(), cipher.getAuthTag()]);

  return {
    encrypted: encrypted.toString('base64'),
    iv: iv.toString('base64'),
  };
}

/**
 * Decrypt a private key retrieved from database storage.
 * Authenticates ciphertext - throws if secret is wrong or data tampered.
 * @complexity O(scryptSync + aes) - scrypt is intentionally slow for key derivation
 */
export function decryptPrivateKey(encryptedData: EncryptedData, secret: string): Uint8Array {
  const key = deriveKey(secret);
  const iv = Buffer.from(encryptedData.iv, 'base64');
  const encrypted = Buffer.from(encryptedData.encrypted, 'base64');

  // Extract auth tag from end of encrypted data
  const authTag = encrypted.subarray(encrypted.length - AUTH_TAG_LENGTH);
  const ciphertext = encrypted.subarray(0, encrypted.length - AUTH_TAG_LENGTH);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return new Uint8Array(decrypted);
}
