import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { encryptPrivateKey, decryptPrivateKey } from '../crypto/encryption.js';
import { createContactCard, signCard, type ContactCard, type SignedCard } from '../crypto/contact-card.js';
import { computeNodeCode, formatCodeText, generateMldsaKeyPair } from '../crypto/node-code.js';
import { generateNodeCa, nodeLeafIsFor, signNodeLeaf } from '../tls/node-ca.js';
import { nodeLeafName } from '../proxy/idknet-host.js';
import { computeHashDomain } from '../crypto/hash-domain.js';
import { signRequest, type SignedHeaders } from '../crypto/signing.js';
import { generateSelfSignedCert, computeCertFingerprint } from '../crypto/tls-cert.js';
import { generateCa, signLeaf, describeCa, crossSignCa, dnsNameAllowed, type CaCurve } from '../tls/custom-ca.js';
import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import { ipv6ToBytes } from '../net/ip-classify.js';

/**
 * How devices trust the node. 'private': only the personal CA, which each device installs.
 * 'easy': the doors also send a Let's Encrypt certificate to callers that ask for the Duck
 * DNS name, so a browser needs no install. Private is the default.
 */
export type TrustMode = 'easy' | 'private';

export const TRUST_MODES: readonly TrustMode[] = ['easy', 'private'];

/** Thrown when the owner asks for a trust mode the node cannot use yet. */
export class TrustModeError extends Error {}

/** A personal CA as stored: the certificate is public, the key is encrypted at rest. */
export interface StoredCa {
  id: string;
  /**
   * current: signs the doors' certificates. next: made by "Prepare a new CA", and not in use
   * yet. previous: the old CA during the overlap after a switch.
   */
  role: 'current' | 'next' | 'previous';
  certPem: string;
  keyEncrypted: string;
  keyIv: string;
  createdAt: Date;
  /** Only on the previous CA: its signed copy of the new CA. */
  crossSignedPem?: string | null;
  /** Only on the previous CA: when the overlap ends. */
  overlapEndsAt?: Date | null;
  /** Only on the previous CA: when the node emailed the owner that the overlap ends soon. */
  overlapRemindedAt?: Date | null;
}

/** The overlap after a switch: the public door still lets in callers that trust only the old CA. */
export interface CaOverlap {
  endsAt: Date;
  /** The latest end an extension can reach: the old CA's own end. */
  latestEnd: Date;
  /** The old CA's signed copy of the new CA, sent on the public door. */
  crossSignedPem: string;
  /** When the node emailed the owner that this overlap ends soon. An extension clears it. */
  remindedAt: Date | null;
}

/** Thrown when a step of replacing the CA does not fit the current state, such as a switch with no new CA. */
export class CaStepError extends Error {}

/** Why the CA panel asks the owner to replace the CA. */
export type CaWarning = 'old-key-type' | 'ends-soon' | 'no-name-limit';

export interface CaInfo {
  keyType: CaCurve;
  notBefore: Date;
  notAfter: Date;
  warnings: CaWarning[];
}

export interface IdentityDb {
  getIdentity(): Promise<
    | ({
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
        duckdnsAdminHostname: string | null;
        duckdnsAdminIp: string | null;
        duckdnsAdminLastSuccessAt: Date | null;
        duckdnsAdminLastError: string | null;
        connectivityLastCheckedAt: Date | null;
        connectivityLastDetectedIp: string | null;
        webhookUrlEncrypted: string | null;
        webhookUrlIv: string | null;
        webhookLastFiredAt: Date | null;
        webhookLastError: string | null;
        webhookLastAddress: string | null;
        webhookLastKind: string | null;
        trustMode: TrustMode;
        letsencryptCertPem: string | null;
        letsencryptKeyEncrypted: string | null;
        letsencryptKeyIv: string | null;
        letsencryptAccountKeyEncrypted: string | null;
        letsencryptAccountKeyIv: string | null;
        letsencryptNotAfter: Date | null;
        letsencryptLastAttemptAt: Date | null;
        letsencryptLastError: string | null;
      } & Partial<PostQuantumIdentityRow> &
        Partial<LetsEncryptWildcardRow>)
    | null
  >;
  /** Store the node's ML-DSA-87 key and its node CA and leaf. Private keys come encrypted. */
  setPostQuantumIdentity(data: PostQuantumIdentityRow): Promise<void>;
  createIdentity(data: {
    nickname: string;
    publicKey: string;
    hashDomain: string;
    privateKeyEncrypted: string;
    encryptionIv: string;
  }): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
  clearNodeUrl(): Promise<void>;
  updateTlsCert(data: {
    tlsCertPem: string;
    tlsKeyEncrypted: string;
    tlsKeyIv: string;
    tlsFingerprint: string;
  }): Promise<void>;
  setTrustMode(mode: TrustMode): Promise<void>;
  /** The node's current personal CA, or null before the first boot makes one. */
  getCurrentCa(): Promise<StoredCa | null>;
  /** Store a new CA as the current one. Only for a node that has none yet. */
  addCurrentCa(data: { certPem: string; keyEncrypted: string; keyIv: string }): Promise<void>;
  /** The CA that "Prepare a new CA" made, or null when there is none. */
  getNextCa(): Promise<StoredCa | null>;
  /** Store a CA as the next one. Only when there is none yet. */
  addNextCa(data: { certPem: string; keyEncrypted: string; keyIv: string }): Promise<void>;
  /** Delete the next CA and its key. */
  deleteNextCa(): Promise<void>;
  /** The old CA during the overlap, or null when there is none. */
  getPreviousCa(): Promise<StoredCa | null>;
  /** In one step: the current CA becomes previous, with the overlap; the next CA becomes current. */
  switchToNextCa(overlap: { crossSignedPem: string; endsAt: Date }): Promise<void>;
  /** Store a new copy and end for the overlap, and clear the reminder. */
  setOverlap(overlap: { crossSignedPem: string; endsAt: Date }): Promise<void>;
  /** Record when the node emailed the owner that the overlap ends soon. */
  setOverlapReminded(at: Date): Promise<void>;
  /** Delete the old CA, its key, and its copy. */
  deletePreviousCa(): Promise<void>;
  setDuckdnsConfig(data: {
    hostname: string;
    adminHostname: string | null;
    tokenEncrypted: string;
    tokenIv: string;
  }): Promise<void>;
  clearDuckdnsConfig(): Promise<void>;
  recordDuckdnsCheck(data: { checkedAt: Date; successAt?: Date; error?: string }): Promise<void>;
  recordDuckdnsAdminCheck(data: { ip?: string; successAt?: Date; error?: string }): Promise<void>;
  recordConnectivityCheck(data: { checkedAt: Date; detectedIp?: string }): Promise<void>;
  setWebhookConfig(data: { urlEncrypted: string; urlIv: string }): Promise<void>;
  clearWebhookConfig(): Promise<void>;
  recordWebhookFire(data: { firedAt: Date; address?: string; kind?: string; error: string | null }): Promise<void>;
  setLetsEncryptCert(data: {
    certPem: string;
    keyEncrypted: string;
    keyIv: string;
    accountKeyEncrypted: string;
    accountKeyIv: string;
    notAfter: Date;
    attemptedAt: Date;
  }): Promise<void>;
  clearLetsEncryptCert(): Promise<void>;
  recordLetsEncryptError(data: { attemptedAt: Date; error: string }): Promise<void>;
  /** Store the wildcard for the apps' public names, and clear its last error. */
  setLetsEncryptWildcardCert(data: {
    certPem: string;
    keyEncrypted: string;
    keyIv: string;
    notAfter: Date;
    attemptedAt: Date;
  }): Promise<void>;
  recordLetsEncryptWildcardError(data: { attemptedAt: Date; error: string }): Promise<void>;
}

/** The wildcard half of the Let's Encrypt columns: `*.<duck>.duckdns.org`, for the apps. */
export interface LetsEncryptWildcardRow {
  letsencryptWildcardCertPem: string | null;
  letsencryptWildcardKeyEncrypted: string | null;
  letsencryptWildcardKeyIv: string | null;
  letsencryptWildcardNotAfter: Date | null;
  letsencryptWildcardLastAttemptAt: Date | null;
  letsencryptWildcardLastError: string | null;
}

/** The post-quantum half of the identity row: all set together, once. */
export interface PostQuantumIdentityRow {
  mldsaPublicKey: string | null;
  mldsaPrivateKeyEncrypted: string | null;
  mldsaKeyIv: string | null;
  nodeCaCertPem: string | null;
  nodeCaKeyEncrypted: string | null;
  nodeCaKeyIv: string | null;
  nodeLeafCertPem: string | null;
  nodeLeafKeyEncrypted: string | null;
  nodeLeafKeyIv: string | null;
}

/** What Settings shows about the wildcard for the apps' public names. No secrets. */
export interface LetsEncryptWildcardStatus {
  names: string[];
  notAfter: Date | null;
  lastAttemptAt: Date | null;
  lastError: string | null;
}

export interface PublicIdentity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: ContactCard;
  /** The hash of the node's two public keys, which friends check the card against. */
  nodeCode: string;
  /** What the QR code shows, and what you send to a friend far away. */
  codeText: string;
}

/** The node-to-node TLS chain: the leaf the doors send for `node.<hash>.idknet`, and its CA. */
export interface NodeTlsMaterial {
  /** The `.idknet` name the leaf is for. */
  servername: string;
  certPem: string;
  keyPem: string;
}

export interface TlsMaterial {
  certPem: string;
  keyPem: string;
  fingerprint: string;
}

export interface DuckdnsConfig {
  hostname: string;
  /** The admin name: a second Duck DNS name, kept at the node's LAN address. Null when not set. */
  adminHostname?: string | null;
  token: string;
}

export interface DuckdnsAdminStatus {
  hostname: string;
  /** The LAN address the admin name points at after the last good update. */
  ip: string | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
}

export interface DuckdnsStatus {
  hostname: string;
  lastCheckedAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  admin: DuckdnsAdminStatus | null;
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

/** A certificate for a friend's names, signed by the personal CA it names. */
export interface FriendLeaf {
  certPem: string;
  keyPem: string;
  /** The CA that signed it, so the caller can tell when the CA changed. */
  caCertPem: string;
}

export interface IdentityService {
  ensureIdentity(): Promise<void>;
  getIdentity(): Promise<PublicIdentity | null>;
  getTlsCert(): Promise<TlsMaterial | null>;
  /** Generate + persist a personal CA on first call if none exists (private key encrypted at rest). */
  ensureCustomCa(): Promise<void>;
  /** The personal CA's PUBLIC certificate (PEM) for download/install, or null if none. */
  getCustomCaCert(): Promise<string | null>;
  /** How devices trust the node: 'private' (personal CA) or 'easy' (also Let's Encrypt). */
  getTrustMode(): Promise<TrustMode>;
  /** Set the trust mode. The easy mode needs a Duck DNS name, so it throws a TrustModeError without one. */
  setTrustMode(mode: TrustMode): Promise<void>;
  /** The current CA's key type, dates, and warnings, for the CA panel in Settings. */
  getCaInfo(): Promise<CaInfo | null>;
  /**
   * Make a new P-384 CA with the role "next", so the owner can install it on each device
   * before the switch. Nothing uses it yet. When one exists, returns it and makes no other.
   */
  prepareNextCa(): Promise<CaInfo>;
  /** The next CA's key type and dates, or null when there is none. */
  getNextCaInfo(): Promise<CaInfo | null>;
  /** The next CA's public certificate (PEM) for download and install, or null when there is none. */
  getNextCaCert(): Promise<string | null>;
  /** Delete the next CA and its key. Changes nothing in use. */
  cancelNextCa(): Promise<void>;
  /**
   * Switch to the next CA: it becomes current, and the old CA signs a copy of it for the
   * overlap. The caller then re-signs the doors' certificate and sends the copy on the public
   * door. Throws a CaStepError with no next CA, or during an overlap.
   */
  switchToNextCa(): Promise<CaOverlap>;
  /** The overlap, or null when there is none. */
  getCaOverlap(): Promise<CaOverlap | null>;
  /** Move the end of the overlap later, with a new copy, but never past the old CA's end. */
  extendCaOverlap(): Promise<CaOverlap>;
  /** End the overlap: delete the old CA's key and its copy. */
  endCaOverlap(): Promise<void>;
  /** Record that the owner got the email that the overlap ends soon. */
  markCaOverlapReminded(): Promise<void>;
  /**
   * Replace the served cert with a CA-signed leaf (when a CA exists) so a device that
   * trusts the CA gets a valid secure context — the thing a PWA + crypto.subtle require.
   * Signs a new leaf when the current one misses one of the node's addresses, has one the
   * node no longer has, or runs out soon; else a no-op. Keeps the self-signed fallback
   * when no CA exists yet. Called at boot, and after an address may have changed.
   * Returns true when it signed a new leaf, so the caller can swap it into the doors.
   */
  ensureServingCert(options?: {
    /** The host's LAN address now. Null or left out: no LAN address in the leaf. */
    lanIp?: string | null;
  }): Promise<boolean>;
  /**
   * Sign a certificate for a friend's names (`<hash>.idknet`, `*.<hash>.idknet`) with the
   * current personal CA. The egress door shows it to this node's apps, which trust only
   * that CA. Null when the node has no CA. Not stored: the caller keeps it in memory.
   */
  signFriendLeaf(friendHashDomain: string): Promise<FriendLeaf | null>;
  getDuckdnsConfig(): Promise<DuckdnsConfig | null>;
  getDuckdnsStatus(): Promise<DuckdnsStatus | null>;
  setDuckdnsConfig(config: DuckdnsConfig): Promise<void>;
  clearDuckdnsConfig(): Promise<void>;
  recordDuckdnsCheck(result: { success: boolean; error?: string }): Promise<void>;
  /** Record an update of the admin name: the LAN address it now points at, or the error. */
  recordDuckdnsAdminCheck(result: { success: boolean; ip?: string; error?: string }): Promise<void>;
  getConnectivityState(): Promise<ConnectivityState | null>;
  recordConnectivityCheck(result: { detectedIp?: string }): Promise<void>;
  getWebhookState(): Promise<WebhookState>;
  setWebhookUrl(url: string): Promise<void>;
  clearWebhookConfig(): Promise<void>;
  recordWebhookFire(data: { address?: string; kind?: string; error: string | null; firedAt?: Date }): Promise<void>;
  testWebhook(): Promise<{ ok: boolean; error?: string }>;
  /** Decrypt and return the stored Let's Encrypt cert, or null. */
  getLetsEncryptCert(): Promise<{
    certPem: string;
    keyPem: string;
    accountKeyPem: string;
    notAfter: Date;
  } | null>;
  /** Admin-facing status (no secrets) — when did we last try, what was the error. */
  getLetsEncryptStatus(): Promise<{
    hasCert: boolean;
    /** The names the stored certificate covers, so Settings can say when one is missing. */
    names: string[];
    notAfter: Date | null;
    lastAttemptAt: Date | null;
    lastError: string | null;
    /** The wildcard for your apps' public names. Null outside the easy mode. */
    wildcard: LetsEncryptWildcardStatus | null;
  }>;
  /** Encrypt and persist a freshly-obtained Let's Encrypt cert. */
  saveLetsEncryptCert(data: { certPem: string; keyPem: string; accountKeyPem: string; notAfter: Date }): Promise<void>;
  clearLetsEncryptCert(): Promise<void>;
  recordLetsEncryptError(error: string): Promise<void>;
  /** Decrypt and return the stored wildcard for `*.<duck>.duckdns.org`, or null. */
  getLetsEncryptWildcardCert(): Promise<{ certPem: string; keyPem: string; notAfter: Date } | null>;
  /** Encrypt and store a new wildcard. */
  saveLetsEncryptWildcardCert(data: { certPem: string; keyPem: string; notAfter: Date }): Promise<void>;
  recordLetsEncryptWildcardError(error: string): Promise<void>;
  /**
   * The name your apps' public names go under, such as `alice.duckdns.org`: in the easy
   * mode with a Duck DNS name, or null. An app's public name is `<app>.<this name>`.
   */
  getPublicAppDomain(): Promise<string | null>;
  /**
   * The Duck DNS settings when the easy mode is on, or null. The one rule for "the easy
   * mode is on", used by the renewal, the doors, boot, and new apps' public names.
   */
  getEasyModeConfig(): Promise<DuckdnsConfig | null>;
  updateNickname(nickname: string): Promise<void>;
  updateNodeUrl(nodeUrl: string): Promise<void>;
  /** Sign a node-to-node request with both node keys: Ed25519 and ML-DSA-87. */
  signRequest(method: string, path: string, body: string | Buffer | null): Promise<SignedHeaders>;
  /** The contact card, signed with both node keys, for a friend's node. */
  getSignedCard(): Promise<SignedCard>;
  /** The leaf and key that the doors send to friends' nodes for `node.<hash>.idknet`. */
  getNodeTls(): Promise<NodeTlsMaterial | null>;
}

export type { SignedHeaders };

// Default nickname assigned when generating a new identity on first boot.
const DEFAULT_NICKNAME = 'my-node';

// 5 years — long enough that operators rarely need to rotate, short enough
// to bound the impact if a node's TLS key is ever compromised.
const TLS_CERT_VALIDITY_DAYS = 365 * 5;

// Re-sign the served CA-leaf when it's within this window of expiry.
const LEAF_RENEW_MARGIN_MS = 30 * 24 * 60 * 60 * 1000;

// The DNS names in a certificate, from its subject alternative names.
function _dnsNames(certPem: string): string[] {
  const san = new X509Certificate(certPem).subjectAltName ?? '';

  return san
    .split(', ')
    .filter((entry) => entry.startsWith('DNS:'))
    .map((entry) => entry.slice('DNS:'.length));
}

type IdentityRow = NonNullable<Awaited<ReturnType<IdentityDb['getIdentity']>>>;

/**
 * The one rule for "the easy mode is on": the trust mode is easy, and Duck DNS has a name
 * and a token. Every check of the mode goes through it.
 *
 * @complexity O(1)
 */
function _isEasyMode(
  row: Pick<IdentityRow, 'trustMode' | 'duckdnsHostname' | 'duckdnsTokenEncrypted' | 'duckdnsTokenIv'> | null,
): row is IdentityRow & { duckdnsHostname: string; duckdnsTokenEncrypted: string; duckdnsTokenIv: string } {
  return row?.trustMode === 'easy' && !!row.duckdnsHostname && !!row.duckdnsTokenEncrypted && !!row.duckdnsTokenIv;
}

/**
 * The wildcard's status for Settings, only in the easy mode.
 *
 * @complexity O(s) where s is the number of names on the certificate
 */
function _wildcardStatus(row: IdentityRow): LetsEncryptWildcardStatus | null {
  if (!_isEasyMode(row)) return null;

  return {
    names: row.letsencryptWildcardCertPem ? _dnsNames(row.letsencryptWildcardCertPem) : [],
    notAfter: row.letsencryptWildcardNotAfter ?? null,
    lastAttemptAt: row.letsencryptWildcardLastAttemptAt ?? null,
    lastError: row.letsencryptWildcardLastError ?? null,
  };
}

// The Duck DNS status the Settings page shows, with the admin name when one is set.
function _duckdnsStatus(row: IdentityRow): DuckdnsStatus | null {
  if (!row.duckdnsHostname) return null;

  return {
    hostname: row.duckdnsHostname,
    lastCheckedAt: row.duckdnsLastCheckedAt,
    lastSuccessAt: row.duckdnsLastSuccessAt,
    lastError: row.duckdnsLastError,
    admin: row.duckdnsAdminHostname
      ? {
          hostname: row.duckdnsAdminHostname,
          ip: row.duckdnsAdminIp,
          lastSuccessAt: row.duckdnsAdminLastSuccessAt,
          lastError: row.duckdnsAdminLastError,
        }
      : null,
  };
}

// One SAN in a form that compares equal however it is written: Node prints an IPv6
// address in the certificate in a longer form than the one the node has.
function _sanKey(value: string): string {
  const version = isIP(value);

  if (version === 6) return `ip:${ipv6ToBytes(value.toLowerCase())?.join('.')}`;
  if (version === 4) return `ip:${value}`;

  return `dns:${value.toLowerCase()}`;
}

// The SANs of a certificate, from Node's "DNS:a, IP Address:b" text.
function _certSanKeys(cert: X509Certificate): Set<string> {
  const keys = new Set<string>();

  for (const entry of (cert.subjectAltName ?? '').split(', ')) {
    const value = entry.replace(/^(DNS|IP Address):/, '');

    if (value) keys.add(_sanKey(value));
  }

  return keys;
}

/**
 * Whether the currently-served cert is a CA-signed leaf with exactly the addresses we want
 * to serve, and isn't near expiry — i.e. no re-sign needed. Returns false for the
 * self-signed fallback (its signature won't verify against the CA), an expired/expiring
 * leaf, a missing SAN, or an extra one, such as a Duck DNS name after a disconnect. Lets
 * ensureServingCert stay idempotent.
 *
 * @complexity O(n) in the SAN count
 */
function _servingCertIsFresh(certPem: string, caCertPem: string, sans: string[]): boolean {
  try {
    const cert = new X509Certificate(certPem);
    const ca = new X509Certificate(caCertPem);

    // Signed by OUR CA — the self-signed fallback is signed by its own key, so this fails for it.
    if (!cert.verify(ca.publicKey)) return false;

    if (new Date(cert.validTo).getTime() < Date.now() + LEAF_RENEW_MARGIN_MS) return false;

    const have = _certSanKeys(cert);
    const want = new Set(sans.map(_sanKey));

    return have.size === want.size && [...want].every((key) => have.has(key));
  } catch {
    return false;
  }
}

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
  /** Extra SAN entries (e.g. the host LAN IP) for the served CA-leaf, until the sidecar supplies them. */
  certExtraSans?: string[];
  /** Where to report a name left off the personal-CA leaf. Defaults to no report. */
  warn?: (message: string) => void;
}): IdentityService {
  const { db, encryptionSecret, nodeUrl, httpsPort, certExtraSans = [], warn = () => {} } = options;

  // The old CA's signed copy of the new CA. Its end is capped at the old CA's own end.
  const crossSignWith = async (oldCa: StoredCa, newCaCertPem: string, endsAt: Date) => {
    const oldKey = decryptPrivateKey({ encrypted: oldCa.keyEncrypted, iv: oldCa.keyIv }, encryptionSecret);
    return crossSignCa({
      newCaCertPem,
      oldCaCertPem: oldCa.certPem,
      oldCaKeyPem: Buffer.from(oldKey).toString('utf-8'),
      notAfter: endsAt,
    });
  };

  // Make a personal CA, named after the node's .idknet name. A device shows this name in its
  // list of CAs. The nickname is "my-node" on every fresh node and can change, so it can not
  // tell two nodes apart; the .idknet name can. Only the key is secret; the certificate is
  // public (downloadable). The key is encrypted at rest like the node's other private keys.
  const makeStoredCa = async (publicKey: string) => {
    const ca = await generateCa(`${computeHashDomain(publicKey)}.idknet personal CA`);
    const { encrypted, iv } = encryptPrivateKey(Buffer.from(ca.keyPem, 'utf-8'), encryptionSecret);
    return { certPem: ca.certPem, keyEncrypted: encrypted, keyIv: iv };
  };

  // Both private keys that sign as the node, decrypted for one use.
  const nodeSigningKeys = async () => {
    const row = await db.getIdentity();

    if (!row) throw new Error('No identity exists — call ensureIdentity first');

    if (!row.mldsaPublicKey || !row.mldsaPrivateKeyEncrypted || !row.mldsaKeyIv) {
      throw new Error('The node has no post-quantum key yet — call ensureIdentity first');
    }

    return {
      ed25519PrivateKey: decryptPrivateKey(
        { encrypted: row.privateKeyEncrypted, iv: row.encryptionIv },
        encryptionSecret,
      ),
      ed25519PublicKey: row.publicKey,
      mldsaPrivateKeyDer: decryptPrivateKey(
        { encrypted: row.mldsaPrivateKeyEncrypted, iv: row.mldsaKeyIv },
        encryptionSecret,
      ),
    };
  };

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

      // The post-quantum half: made once, for a new node and for a node made before it existed.
      const withKeys = await db.getIdentity();

      if (withKeys && !withKeys.mldsaPublicKey) {
        const mldsa = generateMldsaKeyPair();
        const nodeCa = generateNodeCa(nodeLeafName(withKeys.hashDomain), withKeys.nickname);
        const seal = (bytes: Uint8Array) => encryptPrivateKey(bytes, encryptionSecret);
        const mldsaKey = seal(mldsa.privateKeyDer);
        const caKey = seal(Buffer.from(nodeCa.ca.keyPem, 'utf-8'));
        const leafKey = seal(Buffer.from(nodeCa.leaf.keyPem, 'utf-8'));

        await db.setPostQuantumIdentity({
          mldsaPublicKey: mldsa.publicKey,
          mldsaPrivateKeyEncrypted: mldsaKey.encrypted,
          mldsaKeyIv: mldsaKey.iv,
          nodeCaCertPem: nodeCa.ca.certPem,
          nodeCaKeyEncrypted: caKey.encrypted,
          nodeCaKeyIv: caKey.iv,
          nodeLeafCertPem: nodeCa.leaf.certPem,
          nodeLeafKeyEncrypted: leafKey.encrypted,
          nodeLeafKeyIv: leafKey.iv,
        });
      }

      // A node made when the leaf was for the bare `<hash>.idknet` gets a new leaf for
      // `node.<hash>.idknet`, signed by the same node CA, so friends' pins still hold.
      const stored = await db.getIdentity();

      if (
        stored?.mldsaPublicKey &&
        stored.nodeCaCertPem &&
        stored.nodeCaKeyEncrypted &&
        stored.nodeCaKeyIv &&
        stored.nodeLeafCertPem &&
        stored.mldsaPrivateKeyEncrypted &&
        stored.mldsaKeyIv &&
        !nodeLeafIsFor(stored.nodeLeafCertPem, nodeLeafName(stored.hashDomain))
      ) {
        const caKeyPem = Buffer.from(
          decryptPrivateKey({ encrypted: stored.nodeCaKeyEncrypted, iv: stored.nodeCaKeyIv }, encryptionSecret),
        ).toString('utf-8');
        const leaf = signNodeLeaf({ certPem: stored.nodeCaCertPem, keyPem: caKeyPem }, nodeLeafName(stored.hashDomain));
        const leafKey = encryptPrivateKey(Buffer.from(leaf.keyPem, 'utf-8'), encryptionSecret);

        await db.setPostQuantumIdentity({
          mldsaPublicKey: stored.mldsaPublicKey,
          mldsaPrivateKeyEncrypted: stored.mldsaPrivateKeyEncrypted,
          mldsaKeyIv: stored.mldsaKeyIv,
          nodeCaCertPem: stored.nodeCaCertPem,
          nodeCaKeyEncrypted: stored.nodeCaKeyEncrypted,
          nodeCaKeyIv: stored.nodeCaKeyIv,
          nodeLeafCertPem: leaf.certPem,
          nodeLeafKeyEncrypted: leafKey.encrypted,
          nodeLeafKeyIv: leafKey.iv,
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
      if (!row.mldsaPublicKey || !row.nodeCaCertPem) {
        throw new Error('The node has no post-quantum key yet — call ensureIdentity first');
      }

      const contactCard = createContactCard({
        nickname: row.nickname,
        publicKey: row.publicKey,
        mldsaPublicKey: row.mldsaPublicKey,
        endpoints,
        nodeCaCertPem: row.nodeCaCertPem,
      });
      const nodeCode = computeNodeCode(row.publicKey, row.mldsaPublicKey);

      return {
        nickname: row.nickname,
        publicKey: row.publicKey,
        nodeUrl: row.nodeUrl,
        contactCard,
        nodeCode,
        codeText: formatCodeText({ nodeCode, address: endpoints[0] ?? '', nickname: row.nickname }),
      };
    },

    async getTlsCert() {
      const row = await db.getIdentity();

      if (!row || !row.tlsCertPem || !row.tlsKeyEncrypted || !row.tlsKeyIv || !row.tlsFingerprint) {
        return null;
      }

      const keyBytes = decryptPrivateKey({ encrypted: row.tlsKeyEncrypted, iv: row.tlsKeyIv }, encryptionSecret);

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

      if (await db.getCurrentCa()) return; // a node keeps its CA until the owner replaces it

      await db.addCurrentCa(await makeStoredCa(row.publicKey));
    },

    async prepareNextCa() {
      if (await db.getPreviousCa()) throw new CaStepError('End the overlap before you prepare another new CA.');

      const existing = await db.getNextCa();

      if (existing) return describeCaForOwner(existing.certPem, new Date());

      const row = await db.getIdentity();

      if (!row) throw new Error('prepareNextCa called before ensureIdentity — no node identity exists');

      const ca = await makeStoredCa(row.publicKey);
      await db.addNextCa(ca);
      return describeCaForOwner(ca.certPem, new Date());
    },

    async getNextCaInfo() {
      const ca = await db.getNextCa();
      return ca ? describeCaForOwner(ca.certPem, new Date()) : null;
    },

    async getNextCaCert() {
      return (await db.getNextCa())?.certPem ?? null;
    },

    async cancelNextCa() {
      await db.deleteNextCa();
    },

    async switchToNextCa() {
      const [current, next] = [await db.getCurrentCa(), await db.getNextCa()];

      if (!next) throw new CaStepError('Prepare a new CA first.');
      if (!current) throw new CaStepError('The node has no current CA.');
      if (await db.getPreviousCa()) throw new CaStepError('End the overlap before you switch again.');

      const crossSignedPem = await crossSignWith(current, next.certPem, new Date(Date.now() + CA_OVERLAP_MS));
      const overlap = describeOverlap(current.certPem, crossSignedPem);
      await db.switchToNextCa({ crossSignedPem, endsAt: overlap.endsAt });
      return overlap;
    },

    async getCaOverlap() {
      const previous = await db.getPreviousCa();

      if (!previous?.crossSignedPem) return null;

      return describeOverlap(previous.certPem, previous.crossSignedPem, previous.overlapRemindedAt ?? null);
    },

    async extendCaOverlap() {
      const [previous, current] = [await db.getPreviousCa(), await db.getCurrentCa()];

      if (!previous?.overlapEndsAt || !current) throw new CaStepError('There is no overlap to extend.');

      const from = Math.max(previous.overlapEndsAt.getTime(), Date.now());
      const crossSignedPem = await crossSignWith(previous, current.certPem, new Date(from + CA_OVERLAP_MS));
      const overlap = describeOverlap(previous.certPem, crossSignedPem);
      await db.setOverlap({ crossSignedPem, endsAt: overlap.endsAt });
      return overlap;
    },

    async endCaOverlap() {
      await db.deletePreviousCa();
    },

    async markCaOverlapReminded() {
      await db.setOverlapReminded(new Date());
    },

    async getCustomCaCert() {
      return (await db.getCurrentCa())?.certPem ?? null;
    },

    async getTrustMode() {
      return (await db.getIdentity())?.trustMode ?? 'private';
    },

    async setTrustMode(mode) {
      if (mode === 'easy' && !(await db.getIdentity())?.duckdnsHostname) {
        throw new TrustModeError('The easy way needs a Duck DNS name. Set one up under Host first.');
      }

      await db.setTrustMode(mode);
    },

    async getCaInfo() {
      const ca = await db.getCurrentCa();

      if (!ca) return null;

      return describeCaForOwner(ca.certPem, new Date());
    },

    async ensureServingCert(ensureOptions) {
      const row = await db.getIdentity();
      const ca = await db.getCurrentCa();

      if (!row || !ca) {
        // No CA yet — keep serving the self-signed fallback ensureIdentity backfilled.
        return false;
      }

      const sans = ['localhost', '127.0.0.1'];
      const pushHost = (value: string | null | undefined) => {
        if (!value) return;

        try {
          sans.push(new URL(value).hostname);
        } catch {
          sans.push(value);
        }
      };

      pushHost(row.nodeUrl);
      pushHost(nodeUrl);

      if (row.duckdnsHostname) sans.push(`${row.duckdnsHostname}.duckdns.org`);
      if (row.duckdnsAdminHostname) sans.push(`${row.duckdnsAdminHostname}.duckdns.org`);
      if (row.connectivityLastDetectedIp) sans.push(row.connectivityLastDetectedIp);

      sans.push(...certExtraSans);
      if (ensureOptions?.lanIp) sans.push(ensureOptions.lanIp);

      // M1.1 — the node's own .idknet names, so a device that resolves .idknet (home LAN
      // DNS / WireGuard tunnel) reaches services natively under this same trusted leaf: the
      // apex is the node/federation identity, the wildcard covers per-service subdomains
      // (<svc>.<hash>.idknet). Scoped to OUR hash — a bare *.idknet would also claim peers'
      // identities, which we must never do.
      if (row.hashDomain) {
        sans.push(`${row.hashDomain}.idknet`, `*.${row.hashDomain}.idknet`);
      }

      // Keep DNS names outside the CA's name limit off the leaf: one such name makes devices
      // refuse the whole leaf. Duck DNS names and your own domain come from Let's Encrypt.
      // Filter before the freshness check, so a dropped name does not cause a re-sign each time.
      const { kept, dropped } = _splitByNameLimit(sans);

      // Idempotent: only re-sign when the served cert isn't already a CA-leaf with exactly
      // these addresses and comfortably unexpired.
      if (row.tlsCertPem && _servingCertIsFresh(row.tlsCertPem, ca.certPem, kept)) {
        return false;
      }

      if (dropped.length > 0) {
        warn(
          `Personal-CA certificate: left out ${dropped.join(', ')}. The CA signs only .idknet, localhost, ` +
            ".local, and .home.arpa names, and IP addresses. Let's Encrypt serves other names in the easy mode.",
        );
      }

      const caKeyBytes = decryptPrivateKey({ encrypted: ca.keyEncrypted, iv: ca.keyIv }, encryptionSecret);

      const leaf = await signLeaf({
        caCertPem: ca.certPem,
        caKeyPem: Buffer.from(caKeyBytes).toString('utf-8'),
        commonName: row.hashDomain,
        sans: kept,
      });

      const { encrypted, iv } = encryptPrivateKey(Buffer.from(leaf.keyPem, 'utf-8'), encryptionSecret);

      await db.updateTlsCert({
        tlsCertPem: leaf.certPem,
        tlsKeyEncrypted: encrypted,
        tlsKeyIv: iv,
        tlsFingerprint: computeCertFingerprint(leaf.certPem),
      });

      return true;
    },

    async signFriendLeaf(friendHashDomain) {
      const ca = await db.getCurrentCa();

      if (!ca) return null;

      const caKeyBytes = decryptPrivateKey({ encrypted: ca.keyEncrypted, iv: ca.keyIv }, encryptionSecret);
      const leaf = await signLeaf({
        caCertPem: ca.certPem,
        caKeyPem: Buffer.from(caKeyBytes).toString('utf-8'),
        commonName: friendHashDomain,
        sans: [`${friendHashDomain}.idknet`, `*.${friendHashDomain}.idknet`],
      });

      return { ...leaf, caCertPem: ca.certPem };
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
        adminHostname: row.duckdnsAdminHostname,
        token: Buffer.from(tokenBytes).toString('utf-8'),
      };
    },

    async getDuckdnsStatus() {
      const row = await db.getIdentity();

      return row ? _duckdnsStatus(row) : null;
    },

    async setDuckdnsConfig(config) {
      const { encrypted, iv } = encryptPrivateKey(Buffer.from(config.token, 'utf-8'), encryptionSecret);

      await db.setDuckdnsConfig({
        hostname: config.hostname,
        adminHostname: config.adminHostname ?? null,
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

    async recordDuckdnsAdminCheck(result) {
      await db.recordDuckdnsAdminCheck({
        ip: result.success ? result.ip : undefined,
        successAt: result.success ? new Date() : undefined,
        error: result.success ? undefined : result.error,
      });
    },

    async getConnectivityState() {
      const row = await db.getIdentity();

      if (!row) return null;

      return {
        lastCheckedAt: row.connectivityLastCheckedAt,
        lastDetectedIp: row.connectivityLastDetectedIp,
        duckdns: _duckdnsStatus(row),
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

    async getLetsEncryptCert() {
      const row = await db.getIdentity();

      if (
        !row ||
        !row.letsencryptCertPem ||
        !row.letsencryptKeyEncrypted ||
        !row.letsencryptKeyIv ||
        !row.letsencryptAccountKeyEncrypted ||
        !row.letsencryptAccountKeyIv ||
        !row.letsencryptNotAfter
      ) {
        return null;
      }

      const keyBytes = decryptPrivateKey(
        { encrypted: row.letsencryptKeyEncrypted, iv: row.letsencryptKeyIv },
        encryptionSecret,
      );
      const accountKeyBytes = decryptPrivateKey(
        { encrypted: row.letsencryptAccountKeyEncrypted, iv: row.letsencryptAccountKeyIv },
        encryptionSecret,
      );

      return {
        certPem: row.letsencryptCertPem,
        keyPem: Buffer.from(keyBytes).toString('utf-8'),
        accountKeyPem: Buffer.from(accountKeyBytes).toString('utf-8'),
        notAfter: row.letsencryptNotAfter,
      };
    },

    async getLetsEncryptStatus() {
      const row = await db.getIdentity();

      if (!row) {
        return {
          hasCert: false,
          names: [],
          notAfter: null,
          lastAttemptAt: null,
          lastError: null,
          wildcard: null,
        };
      }

      return {
        hasCert: row.letsencryptCertPem !== null,
        names: row.letsencryptCertPem ? _dnsNames(row.letsencryptCertPem) : [],
        notAfter: row.letsencryptNotAfter,
        lastAttemptAt: row.letsencryptLastAttemptAt,
        lastError: row.letsencryptLastError,
        wildcard: _wildcardStatus(row),
      };
    },

    async saveLetsEncryptCert(data) {
      const key = encryptPrivateKey(Buffer.from(data.keyPem, 'utf-8'), encryptionSecret);
      const accountKey = encryptPrivateKey(Buffer.from(data.accountKeyPem, 'utf-8'), encryptionSecret);

      await db.setLetsEncryptCert({
        certPem: data.certPem,
        keyEncrypted: key.encrypted,
        keyIv: key.iv,
        accountKeyEncrypted: accountKey.encrypted,
        accountKeyIv: accountKey.iv,
        notAfter: data.notAfter,
        attemptedAt: new Date(),
      });
    },

    async clearLetsEncryptCert() {
      await db.clearLetsEncryptCert();
    },

    async recordLetsEncryptError(error) {
      await db.recordLetsEncryptError({ attemptedAt: new Date(), error });
    },

    async getLetsEncryptWildcardCert() {
      const row = await db.getIdentity();

      if (
        !row?.letsencryptWildcardCertPem ||
        !row.letsencryptWildcardKeyEncrypted ||
        !row.letsencryptWildcardKeyIv ||
        !row.letsencryptWildcardNotAfter
      ) {
        return null;
      }

      const keyBytes = decryptPrivateKey(
        { encrypted: row.letsencryptWildcardKeyEncrypted, iv: row.letsencryptWildcardKeyIv },
        encryptionSecret,
      );

      return {
        certPem: row.letsencryptWildcardCertPem,
        keyPem: Buffer.from(keyBytes).toString('utf-8'),
        notAfter: row.letsencryptWildcardNotAfter,
      };
    },

    async saveLetsEncryptWildcardCert(data) {
      const key = encryptPrivateKey(Buffer.from(data.keyPem, 'utf-8'), encryptionSecret);

      await db.setLetsEncryptWildcardCert({
        certPem: data.certPem,
        keyEncrypted: key.encrypted,
        keyIv: key.iv,
        notAfter: data.notAfter,
        attemptedAt: new Date(),
      });
    },

    async recordLetsEncryptWildcardError(error) {
      await db.recordLetsEncryptWildcardError({ attemptedAt: new Date(), error });
    },

    async getPublicAppDomain() {
      const row = await db.getIdentity();

      return _isEasyMode(row) ? `${row.duckdnsHostname.toLowerCase()}.duckdns.org` : null;
    },

    async getEasyModeConfig() {
      return _isEasyMode(await db.getIdentity()) ? this.getDuckdnsConfig() : null;
    },

    async signRequest(method: string, path: string, body: string | Buffer | null) {
      const keys = await nodeSigningKeys();
      return signRequest(method, path, body, keys);
    },

    async getSignedCard() {
      const [identity, keys] = await Promise.all([this.getIdentity(), nodeSigningKeys()]);

      if (!identity) throw new Error('No identity exists — call ensureIdentity first');

      return signCard(identity.contactCard, {
        ed25519PrivateKey: keys.ed25519PrivateKey,
        mldsaPrivateKeyDer: keys.mldsaPrivateKeyDer,
      });
    },

    async getNodeTls() {
      const row = await db.getIdentity();

      if (!row || !row.nodeLeafCertPem || !row.nodeLeafKeyEncrypted || !row.nodeLeafKeyIv) return null;

      const keyBytes = decryptPrivateKey(
        { encrypted: row.nodeLeafKeyEncrypted, iv: row.nodeLeafKeyIv },
        encryptionSecret,
      );

      return {
        servername: nodeLeafName(row.hashDomain),
        certPem: row.nodeLeafCertPem,
        keyPem: Buffer.from(keyBytes).toString('utf-8'),
      };
    },
  };
}

// Implementation details exposed for unit testing (see CLAUDE.md _test pattern).
// New CAs use this key type; an older one gets a warning.
const CURRENT_CA_KEY_TYPE: CaCurve = 'P-384';
// Warn this long before the CA runs out, so the owner has time to move every device.
const CA_ENDS_SOON_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Split the leaf's names into those the personal CA may sign and those it may not.
 * IP addresses always pass; a DNS name passes only inside the CA's name limit.
 * Used by ensureServingCert, so a Duck DNS name never breaks the whole leaf.
 *
 * @complexity O(n) in the number of names
 */
function _splitByNameLimit(names: string[]): { kept: string[]; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];

  for (const name of names) {
    if (isIP(name) || dnsNameAllowed(name)) kept.push(name);
    else if (!dropped.includes(name)) dropped.push(name);
  }

  return { kept, dropped };
}

/**
 * Describe the CA for its owner: key type, dates, and why to replace it, if at all.
 * Used by getCaInfo for the CA panel in Settings and the dashboard notice.
 *
 * @complexity O(n) in the certificate size
 */
function describeCaForOwner(certPem: string, now: Date): CaInfo {
  const { keyType, notBefore, notAfter, hasNameLimit } = describeCa(certPem);
  const warnings: CaWarning[] = [];

  if (keyType !== CURRENT_CA_KEY_TYPE) warnings.push('old-key-type');
  if (!hasNameLimit) warnings.push('no-name-limit');
  if (notAfter.getTime() - now.getTime() < CA_ENDS_SOON_MS) warnings.push('ends-soon');

  return { keyType, notBefore, notAfter, warnings };
}

// The overlap after a switch, and each extension. The owner can end it early.
const CA_OVERLAP_MS = 30 * 24 * 60 * 60 * 1000;

// The overlap as the copy says: it ends with the copy, and no later than the old CA.
function describeOverlap(oldCaCertPem: string, crossSignedPem: string, remindedAt: Date | null = null): CaOverlap {
  return {
    endsAt: new Date(new X509Certificate(crossSignedPem).validTo),
    latestEnd: new Date(new X509Certificate(oldCaCertPem).validTo),
    crossSignedPem,
    remindedAt,
  };
}

export const _test = {
  servingCertIsFresh: _servingCertIsFresh,
  describeCaForOwner,
  splitByNameLimit: _splitByNameLimit,
};
