# trust-store API

Manages known peers and their access permissions.

> **Note:** This is an internal API for use by other services (auth gateway, etc.).
> HTTP endpoints will be added in Epic 5 with proper owner authentication.

## Service Factory

### `createTrustStoreService(db): TrustStoreService`

Create a trust store service instance.

```typescript
import { createTrustStoreService } from '@/trust-store';

const trustStore = createTrustStoreService(db);
```

---

## Peer Management

### `addPeer(contactCard, options?): Promise<TrustedPeer>`

Add a peer from their contact card.

```typescript
// From ContactCard object
const peer = await trustStore.addPeer(contactCard, {
  status: 'trusted',        // default: 'pending'
  accessPolicy: 'allow_all', // default: 'allow_all'
  notes: 'Added manually',
});

// From JSON string
const peer = await trustStore.addPeer('{"version":1,"nickname":"bob",...}');
```

Throws if peer with same public key already exists.

### `getPeerByPublicKey(publicKey): Promise<TrustedPeer | null>`

Look up a peer by public key. Optimized for frequent calls (indexed).

```typescript
const peer = await trustStore.getPeerByPublicKey('ed25519:abc123...');
if (peer) {
  console.log(peer.nickname, peer.status);
}
```

### `listPeers(filters?): Promise<ListPeersResult>`

List peers with optional filtering and pagination.

```typescript
// All peers
const { peers, total } = await trustStore.listPeers();

// Filtered and paginated
const { peers, total } = await trustStore.listPeers({
  status: 'pending',
  limit: 20,
  offset: 0,
});
```

### `updatePeer(publicKey, updates): Promise<TrustedPeer | null>`

Update peer fields. Only provided fields are changed.

```typescript
const peer = await trustStore.updatePeer('ed25519:abc...', {
  status: 'trusted',
  accessPolicy: 'allow_specific',
  serviceExceptions: ['guestbook'],
  allowSharing: false,
  notes: 'Updated',
  endpoints: ['new-ip:8080'],
});
```

Returns `null` if peer not found.

### `removePeer(publicKey): Promise<boolean>`

Remove a peer from the trust store. Idempotent (returns `true` even if not found).

```typescript
await trustStore.removePeer('ed25519:abc...');
```

### `updateLastSeen(publicKey): Promise<void>`

Update the `lastSeen` timestamp. Call when receiving valid requests from a peer.

---

## Access Control

### `canAccessService(publicKey, serviceName): Promise<boolean>`

Check if a peer can access a specific service (fetches peer, then checks policy).

```typescript
if (await trustStore.canAccessService(publicKey, 'guestbook')) {
  // Allow request
}
```

---

## Types

```typescript
type PeerStatus = 'pending' | 'trusted' | 'blocked';
type AccessPolicy = 'allow_all' | 'allow_specific';

interface TrustedPeer {
  id: string;                  // UUID
  nickname: string;
  publicKey: string;           // 'ed25519:...'
  endpoints: string[];
  email: string | null;
  accessPolicy: AccessPolicy;
  serviceExceptions: string[]; // Services to exclude/include
  allowSharing: boolean;       // Can be shared via gossip
  status: PeerStatus;
  notes: string | null;
  addedAt: Date;
  lastSeen: Date | null;
}

interface AddPeerOptions {
  notes?: string;
  status?: PeerStatus;
  accessPolicy?: AccessPolicy;
}

interface ListPeersFilters {
  status?: PeerStatus;
  limit?: number;              // default: 50, max: 200
  offset?: number;
}

interface ListPeersResult {
  peers: TrustedPeer[];
  total: number;
}

interface UpdatePeerFields {
  status?: PeerStatus;
  accessPolicy?: AccessPolicy;
  serviceExceptions?: string[];
  allowSharing?: boolean;
  notes?: string;
  endpoints?: string[];
}
```

---

## Access Policy Examples

```
┌─────────────────────────────────────────────────────────────┐
│ allow_all + exceptions: ['files']                           │
│   guestbook → ✅ allowed                                    │
│   files     → ❌ blocked (in exceptions)                    │
│   photos    → ✅ allowed                                    │
├─────────────────────────────────────────────────────────────┤
│ allow_specific + exceptions: ['guestbook']                  │
│   guestbook → ✅ allowed (in exceptions)                    │
│   files     → ❌ blocked                                    │
│   photos    → ❌ blocked                                    │
└─────────────────────────────────────────────────────────────┘
```
