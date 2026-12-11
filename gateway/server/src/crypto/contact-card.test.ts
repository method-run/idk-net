import { test, expect } from 'vitest';
import { createContactCard, validateContactCard, type ContactCard } from './contact-card.js';

test('createContactCard produces valid v2 structure with hash_domain', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  expect(card.version).toBe(2);
  expect(card.nickname).toBe('my-node');
  expect(card.public_key).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(card.endpoints).toEqual([]);
  expect(card.hash_domain).toMatch(/^[0-9a-f]{8}$/);
});

test('createContactCard hash_domain is deterministic', () => {
  const key = 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const card1 = createContactCard({ nickname: 'a', publicKey: key });
  const card2 = createContactCard({ nickname: 'b', publicKey: key });
  expect(card1.hash_domain).toBe(card2.hash_domain);
});

test('validateContactCard returns no errors for valid v2 card', () => {
  // Build via createContactCard so hash_domain correctly derives from public_key.
  const card = createContactCard({
    nickname: 'test-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    endpoints: [],
  });
  expect(validateContactCard(card)).toEqual([]);
});

test('validateContactCard rejects a card whose hash_domain does not derive from public_key', () => {
  // Shadowing attempt: a card presents a real key but claims a hash_domain that
  // doesn't derive from it. Flip the first hex char to guarantee a different,
  // still-valid-format domain.
  const card = createContactCard({ nickname: 'a', publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
  const wrongDomain = (card.hash_domain[0] === '0' ? '1' : '0') + card.hash_domain.slice(1);
  const shadowed: ContactCard = { ...card, hash_domain: wrongDomain };

  expect(validateContactCard(shadowed)).toContain('hash_domain does not match public_key');
});

test('validateContactCard rejects non-object', () => {
  const errors = validateContactCard('not an object');
  expect(errors).toContain('Contact card must be an object');
});

test('validateContactCard rejects missing version', () => {
  const errors = validateContactCard({
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
  });
  expect(errors.some((e: string) => e.includes('version'))).toBe(true);
});

test('validateContactCard rejects unsupported version', () => {
  const errors = validateContactCard({
    version: 1,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
  });
  expect(errors.some((e: string) => e.includes('Unsupported version'))).toBe(true);
});

test('validateContactCard rejects missing nickname', () => {
  const errors = validateContactCard({ version: 2, public_key: 'ed25519:abc', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('nickname'))).toBe(true);
});

test('validateContactCard rejects missing public_key', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('public_key'))).toBe(true);
});

test('validateContactCard rejects invalid public_key prefix', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'rsa:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
  });
  expect(errors.some((e: string) => e.includes('Invalid public_key format'))).toBe(true);
});

test('validateContactCard rejects missing hash_domain', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('hash_domain'))).toBe(true);
});

test('validateContactCard rejects invalid hash_domain format', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'ZZZZ',
    endpoints: [],
  });
  expect(errors.some((e: string) => e.includes('hash_domain'))).toBe(true);
});

test('validateContactCard rejects missing endpoints', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'ed25519:abc', hash_domain: 'abcd1234' });
  expect(errors.some((e: string) => e.includes('endpoints'))).toBe(true);
});

test('validateContactCard rejects non-array endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: 'nope',
  });
  expect(errors.some((e: string) => e.includes('endpoints must be an array'))).toBe(true);
});

test('validateContactCard collects multiple errors', () => {
  const errors = validateContactCard({});
  expect(errors.length).toBeGreaterThan(1);
});

// Endpoint validation (SSRF prevention)

test('validateContactCard rejects localhost endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['http://localhost:8080'],
  });
  expect(errors.some((e: string) => e.includes('private/internal'))).toBe(true);
});

test('validateContactCard rejects private IP endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['http://192.168.1.1:8080'],
  });
  expect(errors.some((e: string) => e.includes('private/internal'))).toBe(true);
});

test('validateContactCard rejects 10.x.x.x endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['http://10.10.0.5:8080'],
  });
  expect(errors.some((e: string) => e.includes('private/internal'))).toBe(true);
});

test('validateContactCard rejects IPv6 loopback / ULA / mapped-metadata endpoints (SSRF)', () => {
  for (const ep of ['http://[::1]:8080', 'http://[fd00::1]:8080', 'http://[::ffff:169.254.169.254]:8080']) {
    const errors = validateContactCard({
      version: 2,
      nickname: 'x',
      public_key: 'ed25519:abc',
      hash_domain: 'abcd1234',
      endpoints: [ep],
    });
    expect(errors.some((e: string) => e.includes('private/internal'))).toBe(true);
  }
});

test('validateContactCard rejects CGNAT 100.64/10 endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['http://100.64.1.2:8080'],
  });
  expect(errors.some((e: string) => e.includes('private/internal'))).toBe(true);
});

test('validateContactCard accepts a public IPv6 endpoint', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['http://[2606:4700:4700::1111]:8080'],
  });
  expect(errors).toEqual([]);
});

test('validateContactCard rejects non-http endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['ftp://example.com/file'],
  });
  expect(errors.some((e: string) => e.includes('Invalid endpoint scheme'))).toBe(true);
});

test('validateContactCard rejects invalid URL endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['not-a-url'],
  });
  expect(errors.some((e: string) => e.includes('Invalid endpoint URL'))).toBe(true);
});

test('validateContactCard accepts public http endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['http://my-node.example.com:8080'],
  });
  expect(errors).toEqual([]);
});

test('validateContactCard accepts public https endpoints', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['https://my-node.example.com'],
  });
  expect(errors).toEqual([]);
});

// Contact card v3 — TLS fingerprint

const VALID_FINGERPRINT = 'a'.repeat(64);

test('createContactCard returns v3 when tlsFingerprint is provided', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    tlsFingerprint: VALID_FINGERPRINT,
  });

  expect(card.version).toBe(3);
  expect(card.tls_fingerprint).toBe(VALID_FINGERPRINT);
});

test('createContactCard returns v2 when tlsFingerprint is omitted', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  expect(card.version).toBe(2);
  expect(card.tls_fingerprint).toBeUndefined();
});

test('validateContactCard accepts a valid v3 card', () => {
  const errors = validateContactCard({
    version: 3,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
    tls_fingerprint: VALID_FINGERPRINT,
  });
  expect(errors).toEqual([]);
});

test('validateContactCard rejects a v3 card with missing tls_fingerprint', () => {
  const errors = validateContactCard({
    version: 3,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
  });
  expect(errors.some((e: string) => e.includes('tls_fingerprint'))).toBe(true);
});

test('validateContactCard rejects a v3 card with malformed tls_fingerprint', () => {
  const errors = validateContactCard({
    version: 3,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
    tls_fingerprint: 'NOT-HEX',
  });
  expect(errors.some((e: string) => e.includes('tls_fingerprint'))).toBe(true);
});

test('validateContactCard still accepts a v2 card with no tls_fingerprint', () => {
  const errors = validateContactCard({
    version: 2,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: [],
  });
  expect(errors).toEqual([]);
});

test('validateContactCard rejects endpoints with control characters (log-injection protection)', () => {
  const errors = validateContactCard({
    version: 3,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['https://example.com/p\r\n[CRITICAL] fake log entry'],
    tls_fingerprint: VALID_FINGERPRINT,
  });
  expect(errors.some((e: string) => e.includes('control characters'))).toBe(true);
});

test('validateContactCard rejects endpoints with embedded NUL byte', () => {
  const errors = validateContactCard({
    version: 3,
    nickname: 'x',
    public_key: 'ed25519:abc',
    hash_domain: 'abcd1234',
    endpoints: ['https://example.com/\x00admin'],
    tls_fingerprint: VALID_FINGERPRINT,
  });
  expect(errors.some((e: string) => e.includes('control characters'))).toBe(true);
});

const DUMMY_CA_PEM = '-----BEGIN CERTIFICATE-----\nMIIBdummydummydummy\n-----END CERTIFICATE-----';
const TEST_KEY = 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

test('createContactCard carries tls_ca when a CA cert is provided (additive — still v3)', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: TEST_KEY,
    tlsFingerprint: VALID_FINGERPRINT,
    caCertPem: DUMMY_CA_PEM,
  });
  expect(card.tls_ca).toBe(DUMMY_CA_PEM);
  expect(card.version).toBe(3); // additive field, not a breaking version bump
});

test('createContactCard omits tls_ca when no CA cert is provided (back-compat)', () => {
  const card = createContactCard({ nickname: 'my-node', publicKey: TEST_KEY, tlsFingerprint: VALID_FINGERPRINT });
  expect(card.tls_ca).toBeUndefined();
});

test('validateContactCard accepts a card carrying a valid tls_ca', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: TEST_KEY,
    tlsFingerprint: VALID_FINGERPRINT,
    caCertPem: DUMMY_CA_PEM,
  });
  expect(validateContactCard(card)).toEqual([]);
});

test('validateContactCard rejects a malformed tls_ca (not a PEM)', () => {
  const card = createContactCard({ nickname: 'my-node', publicKey: TEST_KEY, tlsFingerprint: VALID_FINGERPRINT });
  const bad: ContactCard = { ...card, tls_ca: 'not-a-pem' };
  expect(validateContactCard(bad).some((e: string) => e.includes('tls_ca'))).toBe(true);
});
