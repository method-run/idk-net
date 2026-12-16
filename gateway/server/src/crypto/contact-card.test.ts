import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect, beforeAll } from 'vitest';
import { openSignedCard, primaryEndpoint, validateContactCard, type ContactCard } from './contact-card.js';
import { generateCa } from '../tls/custom-ca.js';
import { createTestNode, type TestNode } from './test-helpers.js';

let node: TestNode;
let other: TestNode;

beforeAll(async () => {
  [node, other] = await Promise.all([createTestNode({ nickname: 'alice' }), createTestNode()]);
});

const withEndpoints = (endpoints: unknown) => ({ ...node.card, endpoints });

test('createContactCard makes a valid version 4 card', () => {
  expect(node.card.version).toBe(4);
  expect(node.card.hash_domain).toBe(node.hashDomain);
  expect(validateContactCard(node.card)).toEqual([]);
});

test('primaryEndpoint is the first endpoint', () => {
  expect(primaryEndpoint({ endpoints: ['https://a.example', 'https://b.example'] })).toBe('https://a.example');
  expect(primaryEndpoint({ endpoints: [] })).toBeUndefined();
});

test('validateContactCard refuses older versions and bad fields, and collects every error', () => {
  expect(validateContactCard(null)).toEqual(['Contact card must be an object']);
  expect(validateContactCard({ ...node.card, version: 3 })).toContain('Unsupported version: 3');

  const errors = validateContactCard({ version: 4 });

  expect(errors).toEqual(
    expect.arrayContaining([
      'Missing nickname',
      'Missing public_key',
      'Missing mldsa_public_key',
      'Invalid hash_domain format: must be 8 lowercase hex chars',
      'Missing endpoints',
      'Invalid node_ca: must be an ML-DSA-87 CA certificate (PEM)',
    ]),
  );
});

test('validateContactCard refuses a hash_domain that does not derive from public_key', () => {
  expect(validateContactCard({ ...node.card, hash_domain: other.hashDomain })).toContain(
    'hash_domain does not match public_key',
  );
});

test('validateContactCard refuses a node_ca that is not an ML-DSA-87 CA', async () => {
  const personalCa = await generateCa('a P-384 CA');

  expect(validateContactCard({ ...node.card, node_ca: personalCa.certPem })).toContain(
    'Invalid node_ca: must be an ML-DSA-87 CA certificate (PEM)',
  );
  expect(validateContactCard({ ...node.card, node_ca: node.nodeCa.leaf.certPem })).toContain(
    'Invalid node_ca: must be an ML-DSA-87 CA certificate (PEM)',
  );
});

test('validateContactCard refuses a bad ML-DSA key', () => {
  expect(validateContactCard({ ...node.card, mldsa_public_key: node.publicKey })).toContain('Invalid mldsa_public_key');
});

test.each([
  ['localhost', 'http://localhost:9090'],
  ['a private IP', 'http://192.168.1.5:8443'],
  ['10.x', 'http://10.0.0.1'],
  ['IPv6 loopback', 'http://[::1]:8443'],
  ['IPv6 ULA', 'http://[fd00::1]:8443'],
  ['IPv4-mapped metadata', 'http://[::ffff:169.254.169.254]/'],
  ['CGNAT', 'http://100.64.0.1'],
  ['a non-http scheme', 'ftp://203.0.113.1'],
  ['an invalid URL', 'not a url'],
  ['a control character', 'https://203.0.113.1/\nfake-log-line'],
  ['a NUL byte', 'https://203.0.113.1/\u0000'],
])('validateContactCard refuses %s in endpoints', (_label, endpoint) => {
  expect(validateContactCard(withEndpoints([endpoint])).length).toBeGreaterThan(0);
});

test('validateContactCard refuses endpoints that are not an array', () => {
  expect(validateContactCard(withEndpoints('https://203.0.113.1')).length).toBeGreaterThan(0);
});

test.each([['http://203.0.113.1:9090'], ['https://node.example.org:8443'], ['https://[2001:4860::1]:8443']])(
  'validateContactCard accepts the public endpoint %s',
  (endpoint) => {
    expect(validateContactCard(withEndpoints([endpoint]))).toEqual([]);
  },
);

test('openSignedCard opens a signed card and gives its node code', async () => {
  const issuedAt = new Date('2026-12-01T00:00:00Z');
  const opened = await openSignedCard(await node.signedCard({}, issuedAt), node.nodeCode);

  expect(opened).toEqual({ ok: true, card: node.card, issuedAt, nodeCode: node.nodeCode });
});

test('openSignedCard refuses a card that does not match the scanned node code', async () => {
  const opened = await openSignedCard(await node.signedCard(), other.nodeCode);

  expect(opened).toMatchObject({ ok: false, error: 'The card does not match the node code' });
});

test('openSignedCard refuses a card with keys swapped in', async () => {
  // The other node's ML-DSA key in this node's card: the node code no longer matches.
  const swapped = await node.signedCard({ mldsa_public_key: other.mldsaPublicKey });

  expect(await openSignedCard(swapped, node.nodeCode)).toMatchObject({ ok: false });
  // With no scanned code the card is self-consistent only if both signatures hold, and the
  // ML-DSA signature was made with a key that is not in the card.
  expect(await openSignedCard(swapped)).toMatchObject({ ok: false, error: 'The card signatures are not valid' });
});

test('openSignedCard refuses a changed payload, and either missing signature', async () => {
  const signed = await node.signedCard();
  const payload = JSON.parse(signed.payload) as ContactCard & { issued_at: string };
  const changed = JSON.stringify({ ...payload, endpoints: ['https://198.51.100.7:8443'] });

  expect(await openSignedCard({ ...signed, payload: changed }, node.nodeCode)).toMatchObject({
    ok: false,
    error: 'The card signatures are not valid',
  });
  expect(await openSignedCard({ ...signed, sig_mldsa87: other.mldsaPublicKey })).toMatchObject({ ok: false });
  expect(await openSignedCard({ ...signed, sig_ed25519: undefined })).toMatchObject({ ok: false });
});

test('openSignedCard refuses a card with no issued_at, and a card that is too large', async () => {
  const signed = await node.signedCard();
  const { issued_at: _dropped, ...rest } = JSON.parse(signed.payload) as Record<string, unknown>;

  expect(await openSignedCard({ ...signed, payload: JSON.stringify(rest) })).toMatchObject({
    ok: false,
    details: ['Missing or invalid issued_at'],
  });
  expect(await openSignedCard({ ...signed, payload: 'x'.repeat(70_000) })).toMatchObject({
    ok: false,
    error: 'The card is too large',
  });
});
