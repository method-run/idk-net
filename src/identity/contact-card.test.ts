import { describe, it, expect } from 'vitest';
import {
  generateContactCard,
  serializeContactCard,
  validateContactCard,
  type ContactCard,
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
      expect(parsed).not.toHaveProperty('share_id');
    });

    it('includes provided optional fields', () => {
      const card = generateContactCard(mockIdentity, endpoints, {
        email: 'alice@example.com',
      });
      const json = serializeContactCard(card);
      const parsed = JSON.parse(json);

      expect(parsed.email).toBe('alice@example.com');
    });

    it('preserves field order', () => {
      const card = generateContactCard(mockIdentity, endpoints);
      const json = serializeContactCard(card);
      const parsed = JSON.parse(json);

      const keys = Object.keys(parsed);
      expect(keys[0]).toBe('version');
      expect(keys[1]).toBe('nickname');
      expect(keys[2]).toBe('public_key');
      expect(keys[3]).toBe('endpoints');
    });
  });

  describe('validateContactCard', () => {
    it('returns empty array for valid card', () => {
      const card = generateContactCard(mockIdentity, endpoints);
      const errors = validateContactCard(card);
      expect(errors).toEqual([]);
    });

    it('catches missing version', () => {
      const card = { nickname: 'test', public_key: 'ed25519:abc=', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing or invalid version');
    });

    it('catches invalid version', () => {
      const card: ContactCard = {
        ...generateContactCard(mockIdentity, endpoints),
        version: 99 as 1,
      };
      const errors = validateContactCard(card);
      expect(errors).toContain('Unsupported version: 99');
    });

    it('catches missing nickname', () => {
      const card = { version: 1, public_key: 'ed25519:abc=', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing nickname');
    });

    it('catches missing public_key', () => {
      const card = { version: 1, nickname: 'test', endpoints: [] };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing public_key');
    });

    it('catches invalid public_key format', () => {
      const card = {
        version: 1,
        nickname: 'test',
        public_key: 'rsa:invalid',
        endpoints: [],
      };
      const errors = validateContactCard(card);
      expect(errors).toContain('Invalid public_key format');
    });

    it('catches missing endpoints', () => {
      const card = { version: 1, nickname: 'test', public_key: 'ed25519:abc=' };
      const errors = validateContactCard(card);
      expect(errors).toContain('Missing endpoints');
    });

    it('catches non-array endpoints', () => {
      const card = {
        version: 1,
        nickname: 'test',
        public_key: 'ed25519:abc=',
        endpoints: 'not-array',
      };
      const errors = validateContactCard(card);
      expect(errors).toContain('endpoints must be an array');
    });

    it('handles null input', () => {
      const errors = validateContactCard(null);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('handles non-object input', () => {
      const errors = validateContactCard('string');
      expect(errors.length).toBeGreaterThan(0);
    });
  });
});
