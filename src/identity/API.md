# identity API

Node identity management: key generation, storage, and contact cards.

## Identity Service

### `createIdentityService(db, serverSecret): IdentityService`

Factory for the node's identity management.

```typescript
const identityService = createIdentityService(db, process.env.SERVER_SECRET);
```

### `IdentityService.createIdentity(nickname): Promise<Identity>`

Create the node's identity (once per node).

```typescript
const identity = await identityService.createIdentity('alice.home');
// { id, nickname, publicKey, privateKey, createdAt }
```

### `IdentityService.getIdentity(): Promise<Identity | null>`

Retrieve the node's identity with decrypted private key.

### `IdentityService.hasIdentity(): Promise<boolean>`

Check if identity exists (without decryption).

---

## Key Management

### `generateKeyPair(): Promise<KeyPair>`

Generate a new random Ed25519 key pair.

```typescript
const { publicKey, privateKey } = await generateKeyPair();
// publicKey: Uint8Array (32 bytes)
// privateKey: Uint8Array (64 bytes)
```

### `generateKeyPairFromSeed(seed): Promise<KeyPair>`

Deterministic key generation from 32-byte seed (for testing).

### `formatPublicKey(publicKey): string`

Format raw public key as `ed25519:<base64>`.

### `parsePublicKey(formatted): Uint8Array`

Parse formatted public key back to raw bytes. Throws on invalid format.

---

## Contact Cards

### `generateContactCard(identity, endpoints, options?): ContactCard`

Create a shareable contact card.

```typescript
const card = generateContactCard(identity, ['192.168.1.50:8080'], {
  email: 'alice@example.com',
  tlsFingerprint: 'sha256:...',
  shareId: 'abc123',
});
```

### `serializeContactCard(card): string`

Serialize to compact JSON (for QR codes).

### `parseContactCard(json): ParsedContactCard`

Parse and validate JSON contact card. Throws `ContactCardParseError` on invalid input.

### `validateContactCard(card): string[]`

Validate contact card structure. Returns array of error messages (empty if valid).

---

## Private Key Encryption

### `encryptPrivateKey(privateKey, secret): EncryptedData`

Encrypt private key for database storage (AES-256-GCM).

### `decryptPrivateKey(encryptedData, secret): Uint8Array`

Decrypt private key. Throws if secret is wrong or data is tampered.

---

## Types

```typescript
interface Identity {
  id: number;
  nickname: string;
  publicKey: string;        // 'ed25519:...'
  privateKey: Uint8Array;   // Decrypted, 64 bytes
  createdAt: Date;
}

interface KeyPair {
  publicKey: Uint8Array;    // 32 bytes
  privateKey: Uint8Array;   // 64 bytes
}

interface ContactCard {
  version: 1;
  nickname: string;
  public_key: string;
  endpoints: string[];
  email?: string;
  tls_fingerprint?: string;
  share_id?: string;
}

interface EncryptedData {
  encrypted: string;        // Base64 ciphertext + auth tag
  iv: string;               // Base64 IV
}

class ContactCardParseError extends Error {
  errors: string[];         // All validation errors
}
```
