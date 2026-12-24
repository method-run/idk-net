import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';

/**
 * Stores hashed credentials for the node owner.
 * Single-row table for first-boot password setup and login verification.
 * Used by auth routes to validate login attempts.
 *
 * @complexity O(1) per query (single row)
 */
export const ownerCredentials = pgTable('owner_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 255 }).notNull().default('owner'),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores the node's Ed25519 cryptographic identity.
 * Single-row table — key pair generated on first boot.
 * Used by the identity service to sign requests and generate contact cards.
 *
 * @complexity O(1) per query (single row)
 */
export const nodeIdentity = pgTable('node_identity', {
  id: uuid('id').primaryKey().defaultRandom(),
  nickname: varchar('nickname', { length: 64 }).notNull().default('my-node'),
  publicKey: text('public_key').notNull().unique(),
  hashDomain: varchar('hash_domain', { length: 8 }).notNull().default(''),
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  encryptionIv: text('encryption_iv').notNull(),
  nodeUrl: text('node_url'),
  tlsCertPem: text('tls_cert_pem'),
  tlsKeyEncrypted: text('tls_key_encrypted'),
  tlsKeyIv: text('tls_key_iv'),
  tlsFingerprint: text('tls_fingerprint'),
  // DuckDNS dynamic DNS integration (optional, admin opt-in). Token is encrypted
  // at rest with the same AEAD as the Ed25519 and TLS private keys.
  duckdnsHostname: text('duckdns_hostname'),
  duckdnsTokenEncrypted: text('duckdns_token_encrypted'),
  duckdnsTokenIv: text('duckdns_token_iv'),
  duckdnsLastCheckedAt: timestamp('duckdns_last_checked_at', { withTimezone: true }),
  duckdnsLastSuccessAt: timestamp('duckdns_last_success_at', { withTimezone: true }),
  duckdnsLastError: text('duckdns_last_error'),
  // The admin name: a second Duck DNS name, same token, kept at the node's LAN address so
  // devices at home open the admin door by a name that Let's Encrypt can sign.
  duckdnsAdminHostname: text('duckdns_admin_hostname'),
  duckdnsAdminIp: text('duckdns_admin_ip'),
  duckdnsAdminLastSuccessAt: timestamp('duckdns_admin_last_success_at', { withTimezone: true }),
  duckdnsAdminLastError: text('duckdns_admin_last_error'),
  // Connectivity-check state: most recent attempt + most recent detected public IP.
  connectivityLastCheckedAt: timestamp('connectivity_last_checked_at', { withTimezone: true }),
  connectivityLastDetectedIp: text('connectivity_last_detected_ip'),
  // Webhook for "effective address changed" notifications. Admin opt-in.
  // URL is encrypted at rest (same AEAD as Ed25519/TLS/Duck DNS/SMTP secrets)
  // because admins commonly paste URLs that embed an auth token in the path
  // (Slack/Discord/Zapier/n8n shape). last_address + last_kind together let us
  // detect transitions across restarts. If a webhook secret is ever added
  // (HMAC signing) or we support multiple webhooks, migrate to a dedicated
  // webhook_provider table mirroring notification_provider.
  webhookUrlEncrypted: text('webhook_url_encrypted'),
  webhookUrlIv: text('webhook_url_iv'),
  webhookLastFiredAt: timestamp('webhook_last_fired_at', { withTimezone: true }),
  webhookLastError: text('webhook_last_error'),
  webhookLastAddress: text('webhook_last_address'),
  webhookLastKind: text('webhook_last_kind'),
  // How devices trust the node: 'private' (personal CA only) or 'easy' (the doors also
  // send a Let's Encrypt certificate to callers that ask for the Duck DNS name).
  trustMode: varchar('trust_mode', { length: 16 }).notNull().default('private'),
  // Let's Encrypt cert for the admin listener (admin opt-in via Duck DNS).
  // Cert + private key + ACME account key encrypted at rest with the same
  // AEAD as other admin secrets. Account key persists so we don't create a
  // new ACME account each renewal (Let's Encrypt rate-limits new accounts).
  letsencryptCertPem: text('letsencrypt_cert_pem'),
  letsencryptKeyEncrypted: text('letsencrypt_key_encrypted'),
  letsencryptKeyIv: text('letsencrypt_key_iv'),
  letsencryptAccountKeyEncrypted: text('letsencrypt_account_key_encrypted'),
  letsencryptAccountKeyIv: text('letsencrypt_account_key_iv'),
  letsencryptNotAfter: timestamp('letsencrypt_not_after', { withTimezone: true }),
  letsencryptLastAttemptAt: timestamp('letsencrypt_last_attempt_at', { withTimezone: true }),
  letsencryptLastError: text('letsencrypt_last_error'),
  // In the easy mode, the wildcard for `*.<duck>.duckdns.org`: each app's public name. It
  // uses the account key above, and its key is encrypted at rest the same way.
  letsencryptWildcardCertPem: text('letsencrypt_wildcard_cert_pem'),
  letsencryptWildcardKeyEncrypted: text('letsencrypt_wildcard_key_encrypted'),
  letsencryptWildcardKeyIv: text('letsencrypt_wildcard_key_iv'),
  letsencryptWildcardNotAfter: timestamp('letsencrypt_wildcard_not_after', { withTimezone: true }),
  letsencryptWildcardLastAttemptAt: timestamp('letsencrypt_wildcard_last_attempt_at', { withTimezone: true }),
  letsencryptWildcardLastError: text('letsencrypt_wildcard_last_error'),
  // The post-quantum half of the node's identity. The ML-DSA-87 key signs beside the
  // Ed25519 key. The node CA (ML-DSA-87) signs a leaf for `node.<hash>.idknet`, which the doors
  // send only to friends' nodes. Private keys are encrypted at rest with the same AEAD.
  mldsaPublicKey: text('mldsa_public_key'),
  mldsaPrivateKeyEncrypted: text('mldsa_private_key_encrypted'),
  mldsaKeyIv: text('mldsa_key_iv'),
  nodeCaCertPem: text('node_ca_cert_pem'),
  nodeCaKeyEncrypted: text('node_ca_key_encrypted'),
  nodeCaKeyIv: text('node_ca_key_iv'),
  nodeLeafCertPem: text('node_leaf_cert_pem'),
  nodeLeafKeyEncrypted: text('node_leaf_key_encrypted'),
  nodeLeafKeyIv: text('node_leaf_key_iv'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores the devices you enrolled: a phone or laptop that keeps its own P-256 key.
 * A device is enrolled once, on the admin door. Its key then signs requests from
 * anywhere, so the node looks a device up by its public key alone.
 * A revoked row stays, so the list shows what was enrolled and when.
 *
 * @complexity O(1) per query (unique index on public_key_jwk)
 */
export const trustedDevices = pgTable('trusted_devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  nickname: varchar('nickname', { length: 64 }).notNull(),
  // The public key as JWK JSON: what the browser exports, and what Node's
  // createPublicKey reads back, with no format conversion.
  publicKeyJwk: text('public_key_jwk').notNull().unique(),
  status: varchar('status', { length: 16 }).notNull().default('active'),
  enrolledAt: timestamp('enrolled_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  lastSeenIp: text('last_seen_ip'),
  // The SHA-256 fingerprint of the CA this device last said it trusts, after it reached
  // the admin door. The CA panel compares it with the current CA during the overlap.
  caConfirmedFingerprint: text('ca_confirmed_fingerprint'),
  // The address this device last used on each door, and whether the door sent it Let's
  // Encrypt there. A device that uses the personal CA on either door needs the new CA.
  adminDoorName: text('admin_door_name'),
  adminDoorLetsEncrypt: boolean('admin_door_lets_encrypt'),
  publicDoorName: text('public_door_name'),
  publicDoorLetsEncrypt: boolean('public_door_lets_encrypt'),
});

/**
 * One-time enrollment codes. You make a code from the dashboard, and a new phone
 * redeems it with its key within ten minutes. Only the SHA-256 hash of the code is
 * stored, so a copy of the database cannot redeem a live code.
 *
 * @complexity O(1) per query (lookup by code_hash)
 */
export const enrollCodes = pgTable('enroll_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The services your node offers, such as the guestbook. Each row has a name, the
 * address of the service inside your network, and rules for who may reach it.
 * The gateway reads the enabled rows at boot to build its routes, and the
 * dashboard and the road screen list them.
 *
 * @complexity O(1) per query (unique name)
 */
export const services = pgTable('services', {
  id: uuid('id').primaryKey().defaultRandom(),
  // The path prefix /<name>/ for a path service, or the label in <name>.<hash>.idknet for a host service.
  name: varchar('name', { length: 64 }).notNull().unique(),
  // first-party: code in this repository. byo: an app you run yourself. managed: an app that a setup page added, which the node configures (you run the start command).
  tier: varchar('tier', { length: 16 }).notNull().default('first-party'),
  upstreamUrl: text('upstream_url').notNull(),
  // path: reachable at /<name>/. dedicated-port: a whole port of its own. host: <name>.<hash>.idknet.
  exposure: varchar('exposure', { length: 16 }).notNull().default('path'),
  // none, peers, or internet. Recorded only; nothing enforces it yet.
  egress: varchar('egress', { length: 16 }).notNull().default('none'),
  // The app that a setup page added, such as 'gotosocial' or its web client 'phanpy'. Null for other services.
  app: varchar('app', { length: 32 }),
  // The service this one belongs to, such as the GoToSocial app for its web client. Null for most services.
  partOf: varchar('part_of', { length: 64 }),
  // The first path segments that friends' nodes can not reach, such as 'auth' and 'api', when
  // the owner chose a list. Null: the default for the service's kind (services/friend-access.ts).
  friendRefusedPaths: jsonb('friend_refused_paths').$type<string[]>(),
  // The app's public name, such as `social.alice.duckdns.org`, stored when you added it in
  // the easy mode. Null: only `<name>.<hash>.idknet`. It stays when the mode changes.
  publicHost: varchar('public_host', { length: 253 }).unique(),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores the node's personal CAs. Exactly one has the role 'current': it signs the door
 * certificates, and the contact card carries it. At most one has the role 'next': the
 * owner made it to install on devices before the switch, and nothing uses it yet. At most
 * one has the role 'previous': the old CA during the overlap after a switch. The key is encrypted at rest with the
 * same AEAD as the node's other private keys; the certificate is public. Key type and
 * dates are read from the certificate.
 * Used by the identity service (identity-db.ts) and the CA panel in Settings.
 *
 * @complexity O(1) per query (one row per role, enforced by partial unique indexes)
 */
export const nodeCas = pgTable('node_cas', {
  id: uuid('id').primaryKey().defaultRandom(),
  role: varchar('role', { length: 16 }).notNull(),
  certPem: text('cert_pem').notNull(),
  keyEncrypted: text('key_encrypted').notNull(),
  keyIv: text('key_iv').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // Only on the previous CA, during the overlap: its signed copy of the new CA, and the end.
  crossSignedPem: text('cross_signed_pem'),
  overlapEndsAt: timestamp('overlap_ends_at', { withTimezone: true }),
  // Only on the previous CA: when the node emailed the owner that the overlap ends soon.
  overlapRemindedAt: timestamp('overlap_reminded_at', { withTimezone: true }),
});

/**
 * Stores peers that the node owner has added to the trust store.
 * Each peer is identified by their Ed25519 public key.
 * Used by the trust store routes for peer CRUD and by auth middleware for access checks (Slice 5).
 *
 * @complexity O(1) per query (indexed on public_key)
 */
export const trustedPeers = pgTable(
  'trusted_peers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nickname: varchar('nickname', { length: 64 }).notNull(),
    // Null while the friend is card_pending: you have their node code, but not their card.
    publicKey: text('public_key').unique(),
    hashDomain: varchar('hash_domain', { length: 8 }),
    endpoints: jsonb('endpoints').notNull().$type<string[]>().default([]),
    status: varchar('status', { length: 20 }).notNull().default('trusted'),
    // The status before a block: trusted or invited. Unblock gives it back.
    statusBeforeBlock: varchar('status_before_block', { length: 20 }),
    notes: text('notes'),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true }),
    // Card delivery (identity/broadcast-card.ts): the digest of our card that this peer last
    // confirmed, and the retry schedule for a peer that is behind.
    cardConfirmedDigest: text('card_confirmed_digest'),
    cardNextAttemptAt: timestamp('card_next_attempt_at', { withTimezone: true }),
    cardFailedAttempts: integer('card_failed_attempts').notNull().default(0),
    cardLastError: text('card_last_error'),
    // From the friend's card v4: the hash of their two keys that you scanned, their
    // ML-DSA-87 key, the node CA to pin, and when they signed the card you hold.
    nodeCode: text('node_code').unique(),
    mldsaPublicKey: text('mldsa_public_key'),
    nodeCaCertPem: text('node_ca_cert_pem'),
    cardIssuedAt: timestamp('card_issued_at', { withTimezone: true }),
  },
  // Two friends with one node name (<hash>.idknet) can not be told apart (migration 0031).
  (t) => [
    uniqueIndex('trusted_peers_hash_domain_unique')
      .on(t.hashDomain)
      .where(sql`${t.hashDomain} IS NOT NULL`),
  ],
);

/**
 * Stores the admin's notification provider (SMTP) configuration.
 * One row per node_identity, scoped via the foreign key. Admin opts in by
 * supplying SMTP credentials in the Settings UI; password is encrypted at rest
 * with the same AEAD as the Ed25519, TLS, and Duck DNS secrets.
 *
 * @complexity O(1) per query (single row per identity)
 */
export const notificationProvider = pgTable('notification_provider', {
  identityId: uuid('identity_id')
    .primaryKey()
    .references(() => nodeIdentity.id, { onDelete: 'cascade' }),
  smtpHost: text('smtp_host').notNull(),
  smtpPort: integer('smtp_port').notNull(),
  smtpSecure: boolean('smtp_secure').notNull().default(true),
  smtpUsername: text('smtp_username').notNull(),
  smtpPasswordEncrypted: text('smtp_password_encrypted').notNull(),
  smtpPasswordIv: text('smtp_password_iv').notNull(),
  smtpFrom: text('smtp_from').notNull(),
  notifyEmailTo: text('notify_email_to').notNull(),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  lastSendError: text('last_send_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores the node's WireGuard key for the owner tunnel. One row (id 1, by a check), made at
 * the first boot that has the tunnel. The private key is encrypted at rest with the same AEAD as the
 * node's other private keys. Used by the owner tunnel (owner-tunnel/service.ts).
 *
 * @complexity O(1) per query (single row)
 */
export const ownerTunnelServer = pgTable(
  'owner_tunnel_server',
  {
    // Always 1: the node has one tunnel key.
    id: integer('id').primaryKey().default(1),
    publicKey: text('public_key').notNull(),
    privateKeyEncrypted: text('private_key_encrypted').notNull(),
    keyIv: text('key_iv').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('owner_tunnel_server_singleton', sql`${t.id} = 1`)],
);

/**
 * Stores your devices on the owner tunnel: a phone, a tablet, or a computer with the
 * official WireGuard app. The node keeps only each device's public key; the private key
 * is in the config that you scan once. A revoked row stays, so the list shows it, and its
 * tunnel address is free again.
 *
 * @complexity O(1) per query (unique public key; one active device per tunnel address)
 */
export const ownerTunnelDevices = pgTable(
  'owner_tunnel_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 64 }).notNull(),
    publicKey: text('public_key').notNull().unique(),
    // The device's address in the tunnel, such as 10.77.0.2.
    address: varchar('address', { length: 15 }).notNull(),
    // What the device's config names: the node's public address and UDP port, and the
    // tunnel's /24. When one of them changes, the device needs a new config.
    endpointHost: text('endpoint_host').notNull(),
    endpointPort: integer('endpoint_port').notNull(),
    subnetBase: varchar('subnet_base', { length: 11 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('owner_tunnel_devices_active_address_unique')
      .on(t.address)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);
