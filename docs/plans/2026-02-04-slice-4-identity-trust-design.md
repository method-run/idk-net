# Slice 4: Identity and Peer Trust — Design

**Goal:** Give the gateway node a cryptographic identity (Ed25519 key pair) and a trust store for managing peers, with a Settings UI for viewing identity and adding/removing peers.

**Demo:** Log in, navigate to Settings, see your node's public key and contact card QR code. Copy the contact card JSON. Add a peer by pasting their contact card. See it in the peer list. Remove it.

## Gateway Identity

- **Key generation:** On first boot (no identity in DB), generate Ed25519 key pair using `@noble/ed25519`. Happens after migrations, before listen.
- **Private key encryption:** AES-256-GCM with scrypt key derivation from `JWT_SECRET`. Ports the v1 pattern from `src/identity/crypto.ts`.
- **Storage:** Single-row `node_identity` table in gateway-db.
- **Contact card:** Computed on-the-fly from stored identity. Not stored separately.
- **API routes (require auth):**
  - `GET /identity` — returns public key, nickname, and contact card JSON.
  - `PUT /identity/nickname` — updates nickname. Body: `{ nickname: string }`.

### node_identity Table

```
node_identity
├── id: uuid (pk, defaultRandom)
├── nickname: varchar(64, notNull, default 'my-node')
├── publicKey: text (notNull, unique) — "ed25519:<base64>"
├── privateKeyEncrypted: text (notNull) — base64(ciphertext + authTag)
├── encryptionIv: text (notNull) — base64(iv)
└── createdAt: timestamp with timezone (notNull, defaultNow)
```

## Trust Store

- **Minimal access control:** `trusted` or `blocked` status. All trusted peers can access all services. No service-level policies yet.
- **API routes (require auth):**
  - `GET /peers` — list all peers, ordered by `addedAt` desc.
  - `POST /peers` — add peer from contact card JSON. Validates structure, rejects duplicate public keys. Body: `{ contactCard: ContactCard }`.
  - `PUT /peers/:id` — update status, nickname, or notes. Body: partial `{ status?, nickname?, notes? }`.
  - `DELETE /peers/:id` — remove peer.

### trusted_peers Table

```
trusted_peers
├── id: uuid (pk, defaultRandom)
├── nickname: varchar(64, notNull)
├── publicKey: text (notNull, unique) — "ed25519:<base64>"
├── endpoints: jsonb (notNull, default '[]') — string[]
├── status: varchar(20, notNull, default 'trusted') — 'trusted' or 'blocked'
├── notes: text — optional free-text from the owner
├── addedAt: timestamp with timezone (notNull, defaultNow)
└── lastSeen: timestamp with timezone — updated when peer makes a request (Slice 5)
```

## Crypto Module

Lives in `gateway/server/src/crypto/`. Three files ported from v1:

- `keys.ts` — `generateKeyPair()` and `formatPublicKey()` using `@noble/ed25519`.
- `encryption.ts` — `encryptPrivateKey()` and `decryptPrivateKey()` using AES-256-GCM with scrypt.
- `contact-card.ts` — `createContactCard()` and `validateContactCard()`. Pure functions.

### ContactCard Interface

```typescript
interface ContactCard {
  version: 1;
  nickname: string;
  public_key: string;   // "ed25519:<base64>"
  endpoints: string[];   // empty for now
}
```

### Identity Service

`createIdentityService({ db, encryptionSecret })` provides:
- `ensureIdentity()` — generate key pair if missing, return existing.
- `getIdentity()` — return public key, nickname, contact card.
- `updateNickname(nickname)` — update the nickname.

Called during startup: `await identityService.ensureIdentity()` after migrations, before listen.

No `shared/` workspace yet — only the gateway consumes this code. Extract in Slice 5 when other services need signing/verification.

## Gateway Client UI

- Add `'settings'` to the `Page` state union type (no client-side router).
- Dashboard gets a "Settings" link/button.
- **Settings page** (`Settings.tsx`):
  - Fetches `GET /identity` on mount.
  - Displays: nickname (editable with save), public key (read-only), contact card JSON (`<pre>` with copy button), QR code (client-side via `qrcode` npm package).
  - **Peers section:** Fetches `GET /peers`, displays list with nickname, truncated public key, status, remove button.
  - "Add Peer" button: textarea for pasting contact card JSON, save button calls `POST /peers`.
- New client dependency: `qrcode` + `@types/qrcode`.

## Testing

- **Unit tests:**
  - `crypto/keys.test.ts` — key generation, formatPublicKey format.
  - `crypto/encryption.test.ts` — encrypt/decrypt round-trip, wrong secret fails.
  - `crypto/contact-card.test.ts` — createContactCard, validateContactCard rejects bad input.
  - `identity/service.test.ts` — ensureIdentity creates then returns existing. Mock DB.
  - `trust-store/routes.test.ts` — CRUD, duplicate rejection, invalid contact card.
  - `app.test.ts` — integration tests for identity and peer routes.
- **E2e Playwright:** Navigate to Settings, see identity, add peer via pasted contact card, remove peer.
- **Global setup:** Truncate `node_identity` and `trusted_peers` alongside existing tables.
