# Story 2.4: Contact Card Parsing & Validation

**Epic:** 02 - Identity System
**Estimated Effort:** 0.5 days

---

## Description

Parse and validate incoming contact cards from peers. This is the flip side of generation - we need to safely accept contact cards shared by other nodes.

---

## Approach: TDD

1. Write test for valid parsing → Red
2. Implement parser → Green
3. Write tests for each validation failure case → Red each
4. Add validation → Green
5. Write test for version handling → verify graceful handling

---

## Interface Requirements

```typescript
// src/identity/contact-card.ts (additions)

export interface ParsedContactCard extends ContactCard {
  // Same as ContactCard, but guaranteed to be valid
}

/**
 * Parse a contact card from JSON string.
 * Throws ParseError with details if invalid.
 */
export function parseContactCard(json: string): ParsedContactCard;

export class ContactCardParseError extends Error {
  constructor(
    message: string,
    public readonly errors: string[]
  ) {
    super(message);
    this.name = 'ContactCardParseError';
  }
}
```

---

## Tests (TDD)

```typescript
// src/identity/contact-card-parsing.test.ts
import {
  parseContactCard,
  ContactCardParseError,
} from './contact-card';

describe('parseContactCard', () => {
  const validCardJson = JSON.stringify({
    version: 1,
    nickname: 'bob.home',
    public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
    endpoints: ['192.168.1.100:8080'],
  });

  describe('valid cards', () => {
    it('parses minimal valid card', () => {
      const card = parseContactCard(validCardJson);

      expect(card.version).toBe(1);
      expect(card.nickname).toBe('bob.home');
      expect(card.public_key).toBe('ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=');
      expect(card.endpoints).toEqual(['192.168.1.100:8080']);
    });

    it('parses card with optional fields', () => {
      const json = JSON.stringify({
        version: 1,
        nickname: 'bob.home',
        public_key: 'ed25519:BBBBBBB=',
        endpoints: ['192.168.1.100:8080'],
        email: 'bob@example.com',
        tls_fingerprint: 'sha256:ABC123',
        share_id: 'xyz789',
      });

      const card = parseContactCard(json);

      expect(card.email).toBe('bob@example.com');
      expect(card.tls_fingerprint).toBe('sha256:ABC123');
      expect(card.share_id).toBe('xyz789');
    });
  });

  describe('invalid JSON', () => {
    it('throws on non-JSON input', () => {
      expect(() => parseContactCard('not json'))
        .toThrow(ContactCardParseError);
    });

    it('throws on non-object JSON', () => {
      expect(() => parseContactCard('"just a string"'))
        .toThrow(ContactCardParseError);
    });

    it('throws on null', () => {
      expect(() => parseContactCard('null'))
        .toThrow(ContactCardParseError);
    });
  });

  describe('missing fields', () => {
    it('throws on missing version', () => {
      const json = JSON.stringify({
        nickname: 'test',
        public_key: 'ed25519:...',
        endpoints: [],
      });

      expect(() => parseContactCard(json)).toThrow(ContactCardParseError);

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain('Missing or invalid version');
      }
    });

    it('throws on missing nickname', () => {
      const json = JSON.stringify({
        version: 1,
        public_key: 'ed25519:...',
        endpoints: [],
      });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain('Missing nickname');
      }
    });
  });

  describe('invalid values', () => {
    it('throws on invalid public_key prefix', () => {
      const json = JSON.stringify({
        version: 1,
        nickname: 'bob',
        public_key: 'rsa:INVALID',
        endpoints: [],
      });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain('Invalid public_key format');
      }
    });

    it('throws on non-array endpoints', () => {
      const json = JSON.stringify({
        version: 1,
        nickname: 'bob',
        public_key: 'ed25519:VALID',
        endpoints: 'not-an-array',
      });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain('endpoints must be an array');
      }
    });
  });

  describe('version handling', () => {
    it('accepts version 1', () => {
      const card = parseContactCard(validCardJson);
      expect(card.version).toBe(1);
    });

    it('throws on unsupported version', () => {
      const json = JSON.stringify({
        version: 99,
        nickname: 'future',
        public_key: 'ed25519:...',
        endpoints: [],
      });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain('Unsupported version: 99');
      }
    });
  });

  describe('error details', () => {
    it('collects all errors, not just first', () => {
      const json = JSON.stringify({
        // missing version, nickname, public_key, endpoints
      });

      try {
        parseContactCard(json);
      } catch (e) {
        const errors = (e as ContactCardParseError).errors;
        expect(errors.length).toBeGreaterThan(1);
      }
    });
  });
});
```

---

## Implementation Notes

**Error Handling:**
- Collect all validation errors before throwing
- Include all errors in exception for debugging
- Primary error message summarizes the issue

```typescript
export function parseContactCard(json: string): ParsedContactCard {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new ContactCardParseError('Invalid JSON', ['Failed to parse JSON']);
  }

  const errors = validateContactCard(parsed);
  if (errors.length > 0) {
    throw new ContactCardParseError(
      `Invalid contact card: ${errors[0]}`,
      errors
    );
  }

  return parsed as ParsedContactCard;
}
```

**Security:**
- Never trust parsed data without validation
- Validate public key format before using
- Future: validate base64 decodes to correct length

---

## Acceptance Criteria

- [ ] Valid JSON parses successfully
- [ ] Invalid JSON throws with clear error
- [ ] Missing fields are caught
- [ ] Invalid field values are caught
- [ ] All errors collected, not just first
- [ ] Error includes machine-readable error list
