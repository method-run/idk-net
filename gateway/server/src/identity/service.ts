import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { encryptPrivateKey, decryptPrivateKey } from '../crypto/encryption.js';
import { createContactCard, type ContactCard } from '../crypto/contact-card.js';
import { computeHashDomain } from '../crypto/hash-domain.js';
import { signRequest, type SignedHeaders } from '../crypto/signing.js';

export interface IdentityDb {
  getIdentity(): Promise<{ nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string; nodeUrl: string | null } | null>;
  createIdentity(data: { nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string }): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
}

export interface PublicIdentity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: ContactCard;
}

export interface IdentityService {
  ensureIdentity(): Promise<void>;
  getIdentity(): Promise<PublicIdentity | null>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
  signRequest(method: string, path: string, body: string | null): Promise<SignedHeaders>;
}

export type { SignedHeaders };

// Default nickname assigned when generating a new identity on first boot.
const DEFAULT_NICKNAME = 'my-node';

/**
 * Create the identity service for managing the node's Ed25519 key pair.
 * Generates a key pair on first boot and encrypts the private key at rest.
 * Used by the gateway entry point and identity API routes.
 *
 * @complexity O(1)
 */
export function createIdentityService(options: { db: IdentityDb; encryptionSecret: string; nodeUrl?: string }): IdentityService {
  const { db, encryptionSecret, nodeUrl } = options;

  return {
    async ensureIdentity() {
      const existing = await db.getIdentity();

      if (existing) return;

      const { publicKey, privateKey } = await generateKeyPair();
      const formattedPublicKey = formatPublicKey(publicKey);
      const hashDomain = computeHashDomain(formattedPublicKey);
      const { encrypted, iv } = encryptPrivateKey(privateKey, encryptionSecret);

      await db.createIdentity({
        nickname: DEFAULT_NICKNAME,
        publicKey: formattedPublicKey,
        hashDomain,
        privateKeyEncrypted: encrypted,
        encryptionIv: iv,
      });
    },

    async getIdentity() {
      const row = await db.getIdentity();

      if (!row) return null;

      // Prefer admin-configured URL from DB, fall back to env var.
      const effectiveUrl = row.nodeUrl || nodeUrl;
      const endpoints = effectiveUrl ? [effectiveUrl] : [];
      const contactCard = createContactCard({
        nickname: row.nickname,
        publicKey: row.publicKey,
        endpoints,
      });

      return {
        nickname: row.nickname,
        publicKey: row.publicKey,
        nodeUrl: row.nodeUrl,
        contactCard,
      };
    },

    async updateNickname(nickname: string) {
      await db.updateNickname(nickname);
    },

    async updateNodeUrl(newNodeUrl: string) {
      await db.updateNodeUrl(newNodeUrl);
    },

    async signRequest(method: string, path: string, body: string | null) {
      const row = await db.getIdentity();

      if (!row) {
        throw new Error('No identity exists — call ensureIdentity first');
      }

      const privateKey = decryptPrivateKey(
        { encrypted: row.privateKeyEncrypted, iv: row.encryptionIv },
        encryptionSecret,
      );

      return signRequest(method, path, body, privateKey, row.publicKey);
    },
  };
}
