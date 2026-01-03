# crypto API

Request signing and verification for peer-to-peer authentication.

## Core Functions

### `signRequest(method, path, body, privateKey, publicKey, timestamp?): Promise<SignedHeaders>`

Sign an outbound HTTP request.

```typescript
const headers = await signRequest('POST', '/guestbook', '{"msg":"hi"}', privateKey, publicKey);
// headers['X-IDK-Signature'] = '1704067200:base64signature...'
// headers['X-IDK-PublicKey'] = 'ed25519:base64key...'
```

### `verifySignature(method, path, body, signature, publicKey, timeWindow?): Promise<VerificationResult>`

Verify an inbound request signature.

```typescript
const result = await verifySignature('POST', '/guestbook', body, sigHeader, pubKeyHeader);
if (result.valid) {
  console.log('Verified at timestamp:', result.timestamp);
} else {
  console.log('Failed:', result.reason);
  // reasons: 'missing_header' | 'invalid_format' | 'signature_invalid' |
  //          'timestamp_expired' | 'timestamp_future' | 'unknown_key_format'
}
```

### `hashBody(body: string | null): string`

SHA-256 hash of request body (hex encoded). Null treated as empty string.

### `canonicalJson(obj: unknown): string`

Deterministic JSON serialization with sorted keys.

---

## Fastify Plugin

### `signatureVerificationPlugin`

Fastify plugin that verifies signatures on all routes by default.

```typescript
import { signatureVerificationPlugin } from '@/crypto';

await app.register(signatureVerificationPlugin, { timeWindowSeconds: 300 });

// Protected route (default)
app.post('/api', async (request) => {
  const { publicKey, timestamp } = request.peer!;
});

// Unprotected route
app.get('/health', { config: { skipSignatureVerification: true } }, handler);
```

---

## HTTP Client

### `createSignedClient(options): SignedClient`

HTTP client that automatically signs all requests.

```typescript
const client = createSignedClient({ privateKey, publicKey, baseUrl: 'http://peer:8080' });

const response = await client.post<ResponseType>('/endpoint', { data: 'value' });
if (response.ok) {
  console.log(response.data);
} else {
  console.log(response.status, response.error);
}
```

**Methods:** `get<T>(path)`, `post<T>(path, body)`, `put<T>(path, body)`, `delete<T>(path)`

---

## Types

```typescript
interface SignedHeaders {
  'X-IDK-Signature': string;  // '<timestamp>:<base64signature>'
  'X-IDK-PublicKey': string;  // 'ed25519:<base64key>'
}

interface VerificationResult {
  valid: boolean;
  timestamp?: number;         // Unix seconds (when valid)
  reason?: string;            // Failure reason (when invalid)
}

interface VerifiedPeer {
  publicKey: string;          // 'ed25519:...'
  timestamp: number;          // Unix seconds
}

interface SignedClient {
  get<T>(path: string): Promise<SignedClientResponse<T>>;
  post<T>(path: string, body?: unknown): Promise<SignedClientResponse<T>>;
  put<T>(path: string, body?: unknown): Promise<SignedClientResponse<T>>;
  delete<T>(path: string): Promise<SignedClientResponse<T>>;
}

interface SignedClientResponse<T> {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
}
```

