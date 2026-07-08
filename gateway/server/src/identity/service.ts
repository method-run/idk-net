import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { encryptPrivateKey, decryptPrivateKey } from '../crypto/encryption.js';
import { createContactCard, type ContactCard } from '../crypto/contact-card.js';
import { computeHashDomain } from '../crypto/hash-domain.js';
import { signRequest, type SignedHeaders } from '../crypto/signing.js';
import { generateSelfSignedCert, computeCertFingerprint } from '../crypto/tls-cert.js';
import { generateCa } from '../tls/custom-ca.js';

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
    duckdnsHostname: string | null;
    duckdnsTokenEncrypted: string | null;
    duckdnsTokenIv: string | null;
    duckdnsLastCheckedAt: Date | null;
    duckdnsLastSuccessAt: Date | null;
    duckdnsLastError: string | null;
    connectivityLastCheckedAt: Date | null;
    connectivityLastDetectedIp: string | null;
    webhookUrlEncrypted: string | null;
    webhookUrlIv: string | null;
    webhookLastFiredAt: Date | null;
    webhookLastError: string | null;
    webhookLastAddress: string | null;
    webhookLastKind: string | null;
    customCaCertPem: string | null;
    customCaKeyEncrypted: string | null;
    customCaKeyIv: string | null;
  } | null>;
  createIdentity(data: { nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string }): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
  clearNodeUrl(): Promise<void>;
  updateTlsCert(data: { tlsCertPem: string; tlsKeyEncrypted: string; tlsKeyIv: string; tlsFingerprint: string }): Promise<void>;
  setCustomCa(data: { certPem: string; keyEncrypted: string; keyIv: string }): Promise<void>;
  setDuckdnsConfig(data: { hostname: string; tokenEncrypted: string; tokenIv: string }): Promise<void>;
  clearDuckdnsConfig(): Promise<void>;
  recordDuckdnsCheck(data: { checkedAt: Date; successAt?: Date; error?: string }): Promise<void>;
  recordConnectivityCheck(data: { checkedAt: Date; detectedIp?: string }): Promise<void>;
  setWebhookConfig(data: { urlEncrypted: string; urlIv: string }): Promise<void>;
  clearWebhookConfig(): Promise<void>;
  recordWebhookFire(data: { firedAt: Date; address?: string; kind?: string; error: string | null }): Promise<void>;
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

export interface DuckdnsConfig {
  hostname: string;
  token: string;
}

export interface DuckdnsStatus {
  hostname: string;
  lastCheckedAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
}

export interface ConnectivityState {
  lastCheckedAt: Date | null;
  lastDetectedIp: string | null;
  duckdns: DuckdnsStatus | null;
}

export interface WebhookState {
  url: string | null;
  lastFiredAt: Date | null;
  lastError: string | null;
  lastAddress: string | null;
  lastKind: string | null;
}

export interface IdentityService {
  ensureIdentity(): Promise<void>;
  getIdentity(): Promise<PublicIdentity | null>;
  getTlsCert(): Promise<TlsMaterial | null>;
  /** Generate + persist a personal CA on first call if none exists (private key encrypted at rest). */
  ensureCustomCa(): Promise<void>;
  /** The personal CA's PUBLIC certificate (PEM) for download/install, or null if none. */
  getCustomCaCert(): Promise<string | null>;
  getDuckdnsConfig(): Promise<DuckdnsConfig | null>;
  getDuckdnsStatus(): Promise<DuckdnsStatus | null>;
  setDuckdnsConfig(config: DuckdnsConfig): Promise<void>;
  clearDuckdnsConfig(): Promise<void>;
  recordDuckdnsCheck(result: { success: boolean; error?: string }): Promise<void>;
  getConnectivityState(): Promise<ConnectivityState | null>;
  recordConnectivityCheck(result: { detectedIp?: string }): Promise<void>;
  getWebhookState(): Promise<WebhookState>;
  setWebhookUrl(url: string): Promise<void>;
  clearWebhookConfig(): Promise<void>;
  recordWebhookFire(data: { address?: string; kind?: string; error: string | null; firedAt?: Date }): Promise<void>;
  testWebhook(): Promise<{ ok: boolean; error?: string }>;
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
export function createIdentityService(options: {
  db: IdentityDb;
  encryptionSecret: string;
  nodeUrl?: string;
  /** Used to build the Duck DNS-derived endpoint URL when admin opts into Duck DNS. */
  httpsPort?: number;
}): IdentityService {
  const { db, encryptionSecret, nodeUrl, httpsPort } = options;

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

      // Endpoint priority:
      //   1. Admin-saved nodeUrl (explicit override always wins)
      //   2. Duck DNS-derived URL (https://<hostname>.duckdns.org:<port>) when
      //      Duck DNS is configured and we know the HTTPS port
      //   3. Env-var fallback (typically https://localhost:8443)
      let effectiveUrl: string | null | undefined = row.nodeUrl;

      if (!effectiveUrl && row.duckdnsHostname && httpsPort !== undefined) {
        effectiveUrl = `https://${row.duckdnsHostname}.duckdns.org:${httpsPort}`;
      }

      effectiveUrl = effectiveUrl || nodeUrl;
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

    async ensureCustomCa() {
      const row = await db.getIdentity();

      if (!row) {
        throw new Error('ensureCustomCa called before ensureIdentity — no node identity exists');
      }

      if (row.customCaCertPem) return; // already generated; a CA is minted once and kept

      const ca = await generateCa(`${row.nickname} personal CA`);
      // Only the CA private key is secret; the cert is public (downloadable). Encrypt
      // the key at rest with the same AEAD as the node's other private keys.
      const { encrypted, iv } = encryptPrivateKey(Buffer.from(ca.keyPem, 'utf-8'), encryptionSecret);
      await db.setCustomCa({ certPem: ca.certPem, keyEncrypted: encrypted, keyIv: iv });
    },

    async getCustomCaCert() {
      const row = await db.getIdentity();
      return row?.customCaCertPem ?? null;
    },

    async updateNickname(nickname: string) {
      await db.updateNickname(nickname);
    },

    async updateNodeUrl(newNodeUrl: string) {
      await db.updateNodeUrl(newNodeUrl);
    },

    async getDuckdnsConfig() {
      const row = await db.getIdentity();

      if (!row || !row.duckdnsHostname || !row.duckdnsTokenEncrypted || !row.duckdnsTokenIv) {
        return null;
      }

      const tokenBytes = decryptPrivateKey(
        { encrypted: row.duckdnsTokenEncrypted, iv: row.duckdnsTokenIv },
        encryptionSecret,
      );

      return {
        hostname: row.duckdnsHostname,
        token: Buffer.from(tokenBytes).toString('utf-8'),
      };
    },

    async getDuckdnsStatus() {
      const row = await db.getIdentity();

      if (!row || !row.duckdnsHostname) return null;

      return {
        hostname: row.duckdnsHostname,
        lastCheckedAt: row.duckdnsLastCheckedAt,
        lastSuccessAt: row.duckdnsLastSuccessAt,
        lastError: row.duckdnsLastError,
      };
    },

    async setDuckdnsConfig(config) {
      const { encrypted, iv } = encryptPrivateKey(
        Buffer.from(config.token, 'utf-8'),
        encryptionSecret,
      );

      await db.setDuckdnsConfig({
        hostname: config.hostname,
        tokenEncrypted: encrypted,
        tokenIv: iv,
      });

      // Configuring Duck DNS expresses intent to use the Duck DNS-derived endpoint,
      // so clear any previously-saved manual nodeUrl. Admin can re-save a custom
      // Public Endpoint after this if they want to override; that explicit action
      // will then beat the Duck DNS-derived URL.
      await db.clearNodeUrl();
    },

    async clearDuckdnsConfig() {
      await db.clearDuckdnsConfig();
    },

    async recordDuckdnsCheck(result) {
      const now = new Date();
      await db.recordDuckdnsCheck({
        checkedAt: now,
        successAt: result.success ? now : undefined,
        error: result.success ? undefined : result.error,
      });
    },

    async getConnectivityState() {
      const row = await db.getIdentity();

      if (!row) return null;

      const duckdns: DuckdnsStatus | null = row.duckdnsHostname
        ? {
            hostname: row.duckdnsHostname,
            lastCheckedAt: row.duckdnsLastCheckedAt,
            lastSuccessAt: row.duckdnsLastSuccessAt,
            lastError: row.duckdnsLastError,
          }
        : null;

      return {
        lastCheckedAt: row.connectivityLastCheckedAt,
        lastDetectedIp: row.connectivityLastDetectedIp,
        duckdns,
      };
    },

    async recordConnectivityCheck(result) {
      await db.recordConnectivityCheck({
        checkedAt: new Date(),
        detectedIp: result.detectedIp,
      });
    },

    async getWebhookState() {
      const row = await db.getIdentity();

      if (!row || !row.webhookUrlEncrypted || !row.webhookUrlIv) {
        return { url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null };
      }

      const urlBytes = decryptPrivateKey(
        { encrypted: row.webhookUrlEncrypted, iv: row.webhookUrlIv },
        encryptionSecret,
      );

      return {
        url: Buffer.from(urlBytes).toString('utf-8'),
        lastFiredAt: row.webhookLastFiredAt,
        lastError: row.webhookLastError,
        lastAddress: row.webhookLastAddress,
        lastKind: row.webhookLastKind,
      };
    },

    async setWebhookUrl(url: string) {
      const { encrypted, iv } = encryptPrivateKey(Buffer.from(url, 'utf-8'), encryptionSecret);
      await db.setWebhookConfig({ urlEncrypted: encrypted, urlIv: iv });
    },

    async clearWebhookConfig() {
      await db.clearWebhookConfig();
    },

    async recordWebhookFire(data) {
      await db.recordWebhookFire({
        firedAt: data.firedAt ?? new Date(),
        address: data.address,
        kind: data.kind,
        error: data.error,
      });
    },

    async testWebhook() {
      const state = await this.getWebhookState();

      if (!state.url) {
        return { ok: false, error: 'Webhook URL is not configured' };
      }

      const { sendAddressChangeWebhook } = await import('../net/webhook-sender.js');
      // Test fire uses synthetic identifiers + an explicit test:true flag so
      // receivers can distinguish from real address-change events. Crucially,
      // we record the test in lastFiredAt/lastError so the admin gets UI feedback
      // — but we do NOT touch lastAddress/lastKind, since a test isn't a real
      // change and we don't want to perturb the real transition cursor.
      const result = await sendAddressChangeWebhook({
        url: state.url,
        current: { address: 'test', kind: 'ip' },
        previous: null,
        test: true,
      });

      await this.recordWebhookFire({
        error: result.ok ? null : (result.error ?? 'unknown error'),
      });

      return { ok: result.ok, error: result.error };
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
