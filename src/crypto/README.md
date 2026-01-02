# Request Signing & Verification

This module implements cryptographic request signing for peer-to-peer authentication in IDK-Net.

## Why Request Signing?

Every request between IDK-Net nodes is signed by the sender's Ed25519 private key and verified by the receiver. This provides:

### Authentication
The signature proves the sender controls the private key matching their claimed public key. Without the private key, an attacker cannot forge valid signatures—even if they intercept requests.

### Integrity
The request body is hashed and included in the signature. If anyone modifies the body in transit, the signature becomes invalid. This prevents tampering attacks.

### Replay Prevention
Each signature includes a timestamp. Receivers reject signatures older than a configurable time window (default: 5 minutes). This prevents captured requests from being replayed later.

### Endpoint Binding
The HTTP method and path are included in the signature. A signed `POST /guestbook` cannot be replayed as `DELETE /guestbook/123`.

## Signature Format

### What Gets Signed

```
<timestamp>:<method>:<path>:<body-hash>
```

| Component | Description |
|-----------|-------------|
| timestamp | Unix epoch seconds when request was created |
| method | HTTP method, uppercase (GET, POST, PUT, DELETE) |
| path | Full path including query string |
| body-hash | SHA-256 hex hash of body (or hash of empty string) |

### HTTP Headers

Signed requests include two headers:

```
X-IDK-Signature: <timestamp>:<base64-signature>
X-IDK-PublicKey: ed25519:<base64-public-key>
```

### Example

```
Request: POST /guestbook/entries
Body: {"message":"Hello"}

1. Hash body: SHA256('{"message":"Hello"}') → "a1b2c3..."
2. Create payload: "1704067200:POST:/guestbook/entries:a1b2c3..."
3. Sign with Ed25519 private key → "xyz789..."
4. Add headers:
   X-IDK-Signature: 1704067200:xyz789...
   X-IDK-PublicKey: ed25519:abc123...
```

## Usage

### Signing Outbound Requests

```typescript
import { signRequest } from '@/crypto';

const headers = await signRequest(
  'POST',
  '/guestbook/entries',
  JSON.stringify({ message: 'Hello' }),
  privateKey,
  publicKey
);

// headers = {
//   'X-IDK-Signature': '1704067200:xyz789...',
//   'X-IDK-PublicKey': 'ed25519:abc123...'
// }
```

### Verifying Inbound Requests

```typescript
import { verifySignature } from '@/crypto';

const result = await verifySignature(
  request.method,
  request.url,
  request.body,
  request.headers['x-idk-signature'],
  request.headers['x-idk-publickey']
);

if (result.valid) {
  // Request is authenticated
  console.log('Signed at:', result.timestamp);
} else {
  // Reject request
  console.log('Rejection reason:', result.reason);
}
```

### Using the Fastify Plugin

```typescript
import { signatureVerificationPlugin } from '@/crypto';

app.register(signatureVerificationPlugin);

// Protected routes get verified peer info
app.post('/guestbook', async (request) => {
  const { publicKey, timestamp } = request.peer;
  // peer is guaranteed to be verified
});

// Skip verification for public endpoints
app.get('/health', {
  config: { skipSignatureVerification: true }
}, handler);
```

### Using the Signed HTTP Client

```typescript
import { createSignedClient } from '@/crypto';

const client = createSignedClient({ privateKey, publicKey });

// All requests automatically signed
await client.post('http://peer:3000/guestbook', { message: 'Hello' });
```

## Security Considerations

1. **Never log private keys** - The signing functions accept private keys as parameters; never log them.

2. **Constant-time operations** - Ed25519 verification is constant-time by default, preventing timing attacks.

3. **Clock synchronization** - Nodes should have reasonably synchronized clocks. A 60-second future allowance handles minor drift.

4. **Deterministic JSON** - Bodies are serialized with sorted keys to ensure consistent hashing across implementations.

## Configuration

| Environment Variable | Default | Description |
|---------------------|---------|-------------|
| `SIGNATURE_TIME_WINDOW_SECONDS` | 300 | Seconds before signature expires |
