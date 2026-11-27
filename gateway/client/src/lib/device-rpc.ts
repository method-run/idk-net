// The app's half of device RPC: build the signing string, the same as the node's
// deviceSigningString, and sign it with the stored non-extractable key. The result
// is the x-device-* headers the node checks. WebCrypto signs raw ECDSA (IEEE P1363),
// and the node checks with dsaEncoding 'ieee-p1363' to match.

const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const;

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/**
 * The canonical string the gateway expects a device-RPC request to be signed over:
 * METHOD, path (with query), timestamp, and the hex SHA-256 of the body ('' if none).
 * Mirrors the server's deviceSigningString exactly.
 * @complexity O(n) in body length
 */
export async function deviceSigningString(
  method: string,
  path: string,
  ts: number,
  body: string | null,
): Promise<string> {
  const bodyHash = body ? await sha256Hex(body) : '';
  return `${method.toUpperCase()}\n${path}\n${ts}\n${bodyHash}`;
}

/**
 * Sign a device-RPC request and return the x-device-* headers the gateway checks.
 * @complexity O(n) in body length plus one ECDSA sign
 */
export async function deviceSignedHeaders(
  keyPair: CryptoKeyPair,
  method: string,
  path: string,
  ts: number,
  body: string | null,
): Promise<Record<string, string>> {
  const signingString = await deviceSigningString(method, path, ts, body);
  const signature = await crypto.subtle.sign(SIGN_ALG, keyPair.privateKey, new TextEncoder().encode(signingString));
  const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', keyPair.publicKey));

  return {
    'x-device-signature': toHex(signature),
    'x-device-public-key': jwk,
    'x-device-timestamp': String(ts),
  };
}

/**
 * Make a signed device request to the configured gateway. `path` is signed exactly
 * as sent, because the node checks request.url, and credentials are included so the
 * device session cookie (SameSite=None) rides along for later service traffic.
 *
 * @complexity O(n) in body length plus one round-trip
 */
export async function deviceFetch(
  gatewayUrl: string,
  keyPair: CryptoKeyPair,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const ts = Date.now();
  // Both undefined and null mean "no body". JSON.stringify(null) would sign the
  // string "null", but the node reads the body back as null and hashes an empty
  // body, so the signatures would never match.
  const serialized = body === undefined || body === null ? null : JSON.stringify(body);
  const headers = await deviceSignedHeaders(keyPair, method, path, ts, serialized);

  if (serialized !== null) headers['content-type'] = 'application/json';

  return fetch(`${gatewayUrl}${path}`, {
    method,
    headers,
    body: serialized ?? undefined,
    credentials: 'include',
  });
}
