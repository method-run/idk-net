import { test, expect, vi } from 'vitest';
import { generateDeviceKeyPair } from './device-key.ts';
import { deviceSigningString, deviceSignedHeaders, deviceFetch } from './device-rpc.ts';

const ECDSA = { name: 'ECDSA', hash: 'SHA-256' } as const;
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;

// Backed by a concrete ArrayBuffer (not ArrayBufferLike) so it satisfies WebCrypto's
// BufferSource param under TS's stricter typed-array generics.
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));

  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }

  return bytes;
}

const NONCE = '0123456789abcdef0123456789abcdef';

test('deviceSigningString matches the server contract (METHOD\\npath\\nts\\nnonce\\nbodyHash)', async () => {
  expect(await deviceSigningString('post', '/device-rpc/login', 1700000000000, NONCE, null)).toBe(
    `POST\n/device-rpc/login\n1700000000000\n${NONCE}\n`,
  );
  const withBody = await deviceSigningString('PUT', '/x', 1, NONCE, '{"a":1}');
  expect(withBody.split('\n')[4]).toMatch(/^[0-9a-f]{64}$/); // hex SHA-256 of the body
});

test('deviceSignedHeaders emits x-device-* and a signature that verifies against the sent JWK', async () => {
  const keyPair = await generateDeviceKeyPair();
  const ts = 1700000000000;
  const headers = await deviceSignedHeaders(keyPair, 'POST', '/device-rpc/login', ts, null);

  expect(headers['x-device-timestamp']).toBe(String(ts));
  expect(headers['x-device-signature']).toMatch(/^[0-9a-f]+$/);
  const jwk = JSON.parse(headers['x-device-public-key']);
  expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256' });

  // The signature verifies against the sent public key over the exact canonical
  // string the gateway rebuilds — the server-side half is proven in
  // device-rpc/routes.test.ts (real /device-rpc/login → 200).
  const importedPub = await crypto.subtle.importKey('jwk', jwk, P256, false, ['verify']);
  const ok = await crypto.subtle.verify(
    ECDSA,
    importedPub,
    hexToBytes(headers['x-device-signature']),
    new TextEncoder().encode(`POST\n/device-rpc/login\n1700000000000\n${headers['x-device-nonce']}\n`),
  );
  expect(ok).toBe(true);
});

test('each signed request carries a fresh nonce, so the node can refuse a replay', async () => {
  const keyPair = await generateDeviceKeyPair();
  const a = await deviceSignedHeaders(keyPair, 'GET', '/device-rpc/services', 1, null);
  const b = await deviceSignedHeaders(keyPair, 'GET', '/device-rpc/services', 1, null);

  expect(a['x-device-nonce']).toMatch(/^[0-9a-f]{32}$/);
  expect(b['x-device-nonce']).not.toBe(a['x-device-nonce']);
});

test('deviceFetch with a null body signs over an EMPTY body hash (regression: not the string "null")', async () => {
  const keyPair = await generateDeviceKeyPair();
  const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);

  try {
    await deviceFetch('https://node.example:8443', keyPair, 'POST', '/device-rpc/login', null);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://node.example:8443/device-rpc/login');
    expect(init.body ?? undefined).toBeUndefined(); // NO body sent for a null-body call
    expect(init.credentials).toBe('include');

    const headers = init.headers as Record<string, string>;
    const ts = Number(headers['x-device-timestamp']);
    const jwk = JSON.parse(headers['x-device-public-key']);
    const pub = await crypto.subtle.importKey('jwk', jwk, P256, false, ['verify']);

    // The signature must verify over the NO-BODY signing string the server rebuilds.
    const ok = await crypto.subtle.verify(
      ECDSA,
      pub,
      hexToBytes(headers['x-device-signature']),
      new TextEncoder().encode(`POST\n/device-rpc/login\n${ts}\n${headers['x-device-nonce']}\n`),
    );
    expect(ok).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the signature is bound to the request (a tampered path fails to verify)', async () => {
  const keyPair = await generateDeviceKeyPair();
  const headers = await deviceSignedHeaders(keyPair, 'POST', '/device-rpc/login', 1700000000000, null);
  const jwk = JSON.parse(headers['x-device-public-key']);
  const importedPub = await crypto.subtle.importKey('jwk', jwk, P256, false, ['verify']);

  const tampered = new TextEncoder().encode(
    `POST\n/device-rpc/peer-invite\n1700000000000\n${headers['x-device-nonce']}\n`,
  );
  const ok = await crypto.subtle.verify(ECDSA, importedPub, hexToBytes(headers['x-device-signature']), tampered);
  expect(ok).toBe(false);
});
