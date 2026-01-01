# Story 2.3: Contact Card Generation

**Epic:** 02 - Identity System
**Estimated Effort:** 0.5 days

---

## Description

Generate shareable contact cards containing the node's public identity information. Contact cards are JSON structures that can be encoded as QR codes for peer exchange.

---

## Approach: TDD

1. Write test for contact card structure → Red
2. Implement generator → Green
3. Write test for JSON serialization → verify format
4. Write test for optional fields → verify handling

---

## Interface Requirements

```typescript
// src/identity/contact-card.ts

export interface ContactCard {
  version: 1;
  nickname: string;
  public_key: string;       // "ed25519:..."
  endpoints: string[];      // ["192.168.1.50:8080", "alice.local"]
  email?: string;           // Optional
  tls_fingerprint?: string; // Optional, for TOFU
  share_id?: string;        // Optional, for share tracking
}

/**
 * Generate a contact card for this node.
 */
export function generateContactCard(
  identity: Identity,
  endpoints: string[],
  options?: {
    email?: string;
    tlsFingerprint?: string;
    shareId?: string;
  }
): ContactCard;

/**
 * Serialize contact card to JSON string.
 * Suitable for QR code encoding.
 */
export function serializeContactCard(card: ContactCard): string;

/**
 * Validate a contact card structure.
 * Returns list of validation errors (empty if valid).
 */
export function validateContactCard(card: unknown): string[];
```

---

## Tests (TDD)

```typescript
// src/identity/contact-card.test.ts
import {
  generateContactCard,
  serializeContactCard,
  validateContactCard,
  ContactCard,
} from './contact-card';

describe('Contact Card', () => {
  const mockIdentity = {
    id: 1,
    nickname: 'alice.home',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    privateKey: new Uint8Array(64),
    createdAt: new Date(),
  };

  const endpoints = ['192.168.1.50:8080', 'alice.local'];

  describe('generateContactCard', () => {
    it('creates valid contact card', () => {
      const card = generateContactCard(mockIdentity, endpoints);

      expect(card.version).toBe(1);
      expect(card.nickname).toBe('alice.home');
      expect(card.public_key).toBe(mockIdentity.publicKey);
      expect(card.endpoints).toEqual(endpoints);
    });

    it('includes optional fields when provided', () => {
      const card = generateContactCard(mockIdentity, endpoints, {
        email: 'alice@example.com',
        tlsFingerprint: 'sha256:DEADBEEF',
        shareId: 'abc123',
      });

      expect(card.email).toBe('alice@example.com');
      expect(card.tls_fingerprint).toBe('sha256:DEADBEEF');
      expect(card.share_id).toBe('abc123');
    });

    it('omits optional fields when not provided', () => {
      const card = generateContactCard(mockIdentity, endpoints);

      expect(card.email).toBeUndefined();
      expect(card.tls_fingerprint).toBeUndefined();
      expect(card.share_id).toBeUndefined();
    });
  });

  describe('serializeContactCard', () => {
    it('produces valid JSON', () => {
      const card = generateContactCard(mockIdentity, endpoints);
      const json = serializeContactCard(card);

      expect(() => JSON.parse(json)).not.toThrow();
    });

    it('omits undefined optional fields', () => {
      const card = generateContactCard(mockIdentity, endpoints);
      const json = serializeContactCard(card);
      const parsed = JSON.parse(json);

      expect(parsed).not.toHaveProperty('email');
      expect(parsed).not.toHaveProperty('tls_fingerprint');
    });

    it('includes provided optional fields', () => {
      const card = generateContactCard(mockIdentity, endpoints, {
        email: 'alice@example.com',
      });
      const json = serializeContactCard(card);
      const parsed = JSON.parse(json);

      expect(parsed.email).toBe('alice@example.com');
    });
  });

  describe('validateContactCard', () => {
    it('returns empty array for valid card', () => {
      const card = generateContactCard(mockIdentity, endpoints);
      const errors = validateContactCard(card);
      expect(errors).toEqual([]);
    });

    it('catches missing version', () => {
      const card = { nickname: 'test', public_key: 'ed25519:...', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing or invalid version');
    });

    it('catches invalid version', () => {
      const card: ContactCard = { ...generateContactCard(mockIdentity, endpoints), version: 99 as any };
      const errors = validateContactCard(card);
      expect(errors).toContain('Unsupported version: 99');
    });

    it('catches missing nickname', () => {
      const card = { version: 1, public_key: 'ed25519:...', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing nickname');
    });

    it('catches missing public_key', () => {
      const card = { version: 1, nickname: 'test', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing public_key');
    });

    it('catches invalid public_key format', () => {
      const card = { version: 1, nickname: 'test', public_key: 'rsa:invalid', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Invalid public_key format');
    });

    it('catches missing endpoints', () => {
      const card = { version: 1, nickname: 'test', public_key: 'ed25519:...' };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing endpoints');
    });

    it('catches non-array endpoints', () => {
      const card = { version: 1, nickname: 'test', public_key: 'ed25519:...', endpoints: 'not-array' };
      const errors = validateContactCard(card);
      expect(errors).toContain('endpoints must be an array');
    });
  });
});
```

---

## Implementation Notes

**JSON Serialization:**
- Use `JSON.stringify` with undefined-filtering replacer
- Or build object without undefined properties

```typescript
export function serializeContactCard(card: ContactCard): string {
  const output: Record<string, unknown> = {
    version: card.version,
    nickname: card.nickname,
    public_key: card.public_key,
    endpoints: card.endpoints,
  };

  if (card.email) output.email = card.email;
  if (card.tls_fingerprint) output.tls_fingerprint = card.tls_fingerprint;
  if (card.share_id) output.share_id = card.share_id;

  return JSON.stringify(output);
}
```

**Future Versions:**
- Version field allows evolution
- Old clients can reject unsupported versions
- New optional fields can be added without version bump

---

## Acceptance Criteria

- [ ] Contact card has version 1
- [ ] Required fields: version, nickname, public_key, endpoints
- [ ] Optional fields omitted from JSON when not provided
- [ ] Validation catches all required field issues
- [ ] Validation catches invalid public_key format
- [ ] Serialization produces parseable JSON
