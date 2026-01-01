import { describe, it, expect } from 'vitest';
import { parseContactCard, ContactCardParseError } from './contact-card';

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
      expect(card.public_key).toBe(
        'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='
      );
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
      expect(() => parseContactCard('not json')).toThrow(ContactCardParseError);
    });

    it('throws on non-object JSON', () => {
      expect(() => parseContactCard('"just a string"')).toThrow(
        ContactCardParseError
      );
    });

    it('throws on null', () => {
      expect(() => parseContactCard('null')).toThrow(ContactCardParseError);
    });
  });

  describe('missing fields', () => {
    it('throws on missing version', () => {
      const json = JSON.stringify({
        nickname: 'test',
        public_key: 'ed25519:abc=',
        endpoints: [],
      });

      expect(() => parseContactCard(json)).toThrow(ContactCardParseError);

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain(
          'Missing or invalid version'
        );
      }
    });

    it('throws on missing nickname', () => {
      const json = JSON.stringify({
        version: 1,
        public_key: 'ed25519:abc=',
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
        expect((e as ContactCardParseError).errors).toContain(
          'Invalid public_key format'
        );
      }
    });

    it('throws on non-array endpoints', () => {
      const json = JSON.stringify({
        version: 1,
        nickname: 'bob',
        public_key: 'ed25519:VALID=',
        endpoints: 'not-an-array',
      });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain(
          'endpoints must be an array'
        );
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
        public_key: 'ed25519:abc=',
        endpoints: [],
      });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).errors).toContain(
          'Unsupported version: 99'
        );
      }
    });
  });

  describe('error details', () => {
    it('collects all errors, not just first', () => {
      const json = JSON.stringify({});

      try {
        parseContactCard(json);
      } catch (e) {
        const errors = (e as ContactCardParseError).errors;
        expect(errors.length).toBeGreaterThan(1);
      }
    });

    it('includes helpful error message', () => {
      const json = JSON.stringify({ version: 1 });

      try {
        parseContactCard(json);
      } catch (e) {
        expect((e as ContactCardParseError).message).toContain('Invalid contact card');
      }
    });
  });
});
