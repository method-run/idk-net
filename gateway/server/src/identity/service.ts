import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { encryptPrivateKey, decryptPrivateKey } from '../crypto/encryption.js';
import { createContactCard, type ContactCard } from '../crypto/contact-card.js';
import { computeHashDomain } from '../crypto/hash-domain.js';
import { signRequest, type SignedHeaders } from '../crypto/signing.js';
import { generateSelfSignedCert, computeCertFingerprint } from '../crypto/tls-cert.js';

export interface IdentityDb {
  getIdentity(): Promise<{
    nickname: string;
    publicKey: string;
    hashDomain: string;
    privateKeyEncrypted: string;
    encryptionIv: string;
    nodeUrl: string | null;
    tlsCertPem: string | null;
    tlsKeyEncrypted: string | null;
    tlsKeyIv: string | null;
    tlsFingerprint: string | null;
  } | null>;
  createIdentity(data: { nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string }): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
  updateTlsCert(data: { tlsCertPem: string; tlsKeyEncrypted: string; tlsKeyIv: string; tlsFingerprint: string }): Promise<void>;
}

export interface PublicIdentity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: ContactCard;
}

export interface TlsMaterial {
  certPem: string;
  keyPem: string;
  fingerprint: string;
}

export interface IdentityService {
  ensureIdentity(): Promise<void>;
  getIdentity(): Promise<PublicIdentity | null>;
  getTlsCert(): Promise<TlsMaterial | null>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
  signRequest(method: string, path: string, body: string | null): Promise<SignedHeaders>;
}

export type { SignedHeaders };

// Default nickname assigned when generating a new identity on first boot.
const DEFAULT_NICKNAME = 'my-node';

// 5 years — long enough that operators rarely need to rotate, short enough
// to bound the impact if a node's TLS key is ever compromised.
const TLS_CERT_VALIDITY_DAYS = 365 * 5;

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

      if (!existing) {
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
      }

      // Backfill TLS cert for identities created before this column existed (and brand-new ones).
      const current = await db.getIdentity();

      if (current && !current.tlsCertPem) {
        const { certPem, keyPem } = await generateSelfSignedCert({
          commonName: current.hashDomain,
          validityDays: TLS_CERT_VALIDITY_DAYS,
        });
        const { encrypted, iv } = encryptPrivateKey(Buffer.from(keyPem, 'utf-8'), encryptionSecret);
        const tlsFingerprint = computeCertFingerprint(certPem);

        await db.updateTlsCert({
          tlsCertPem: certPem,
          tlsKeyEncrypted: encrypted,
          tlsKeyIv: iv,
          tlsFingerprint,
        });
      }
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
        tlsFingerprint: row.tlsFingerprint ?? undefined,
      });

      return {
        nickname: row.nickname,
        publicKey: row.publicKey,
        nodeUrl: row.nodeUrl,
        contactCard,
      };
    },

    async getTlsCert() {
      const row = await db.getIdentity();

      if (!row || !row.tlsCertPem || !row.tlsKeyEncrypted || !row.tlsKeyIv || !row.tlsFingerprint) {
        return null;
      }

      const keyBytes = decryptPrivateKey(
        { encrypted: row.tlsKeyEncrypted, iv: row.tlsKeyIv },
        encryptionSecret,
      );

      return {
        certPem: row.tlsCertPem,
        keyPem: Buffer.from(keyBytes).toString('utf-8'),
        fingerprint: row.tlsFingerprint,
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
