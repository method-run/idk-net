import { test, expect } from 'vitest';
import { createContactCard, validateContactCard, type ContactCard } from './contact-card.js';

test('createContactCard produces valid structure', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  expect(card.version).toBe(1);
  expect(card.nickname).toBe('my-node');
  expect(card.public_key).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(card.endpoints).toEqual([]);
});

test('validateContactCard returns no errors for valid card', () => {
  const card: ContactCard = {
    version: 1,
    nickname: 'test-node',
    public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    endpoints: [],
  };
  expect(validateContactCard(card)).toEqual([]);
});

test('validateContactCard rejects non-object', () => {
  const errors = validateContactCard('not an object');
  expect(errors).toContain('Contact card must be an object');
});

test('validateContactCard rejects missing version', () => {
  const errors = validateContactCard({ nickname: 'x', public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('version'))).toBe(true);
});

test('validateContactCard rejects unsupported version', () => {
  const errors = validateContactCard({ version: 99, nickname: 'x', public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('Unsupported version'))).toBe(true);
});

test('validateContactCard rejects missing nickname', () => {
  const errors = validateContactCard({ version: 1, public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('nickname'))).toBe(true);
});

test('validateContactCard rejects missing public_key', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', endpoints: [] });
  expect(errors.some((e: string) => e.includes('public_key'))).toBe(true);
});

test('validateContactCard rejects invalid public_key prefix', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'rsa:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('Invalid public_key format'))).toBe(true);
});

test('validateContactCard rejects missing endpoints', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'ed25519:abc' });
  expect(errors.some((e: string) => e.includes('endpoints'))).toBe(true);
});

test('validateContactCard rejects non-array endpoints', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'ed25519:abc', endpoints: 'nope' });
  expect(errors.some((e: string) => e.includes('endpoints must be an array'))).toBe(true);
});

test('validateContactCard collects multiple errors', () => {
  const errors = validateContactCard({});
  expect(errors.length).toBeGreaterThan(1);
});
