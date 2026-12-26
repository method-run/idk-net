// The check of a request signed by a trusted device's key. The road screen's device RPC and
// the public apps door's device check use it.
import type { FastifyRequest } from 'fastify';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { verifyDeviceSignature, isFreshTimestamp, NONCE_PATTERN } from './verify.js';
import type { NonceStore } from './nonce-store.js';

export const DEVICE_SIGNATURE_HEADER = 'x-device-signature';
export const DEVICE_PUBLIC_KEY_HEADER = 'x-device-public-key';
export const DEVICE_TIMESTAMP_HEADER = 'x-device-timestamp';
export const DEVICE_NONCE_HEADER = 'x-device-nonce';

/**
 * Why a signed device request was refused. unknown-device: the node has no active device with
 * this key. bad-time: the device's clock is off, or the request is old.
 */
export type DeviceRefusal =
  'missing-headers' | 'bad-nonce' | 'bad-time' | 'unknown-device' | 'bad-signature' | 'replayed';

/** The words device RPC sends back for each refusal. */
export const DEVICE_REFUSAL_MESSAGES: Record<DeviceRefusal, string> = {
  'missing-headers': 'missing device signature headers',
  'bad-nonce': 'bad nonce',
  'bad-time': 'stale or invalid timestamp',
  'unknown-device': 'device not enrolled',
  'bad-signature': 'bad signature',
  replayed: 'replayed request',
};

/**
 * Read the device signature headers, check them against the stored key, and
 * return the matched device. Shared by login, which starts the session, by the
 * action routes, which check every call, and by the public apps door's device check.
 *
 * @complexity O(1) plus one DB lookup
 */
export async function verifySignedDeviceRequest(
  request: FastifyRequest,
  trustedDevicesDb: Pick<TrustedDevicesDb, 'findActiveByPublicKey'>,
  nonces: NonceStore,
): Promise<{ ok: true; device: { id: string; nickname: string } } | { ok: false; reason: DeviceRefusal }> {
  const signatureHex = pickHeader(request, DEVICE_SIGNATURE_HEADER);
  const publicKeyJwk = pickHeader(request, DEVICE_PUBLIC_KEY_HEADER);
  const tsRaw = pickHeader(request, DEVICE_TIMESTAMP_HEADER);
  const nonce = pickHeader(request, DEVICE_NONCE_HEADER);

  if (!signatureHex || !publicKeyJwk || !tsRaw || !nonce) {
    return { ok: false, reason: 'missing-headers' };
  }

  if (!NONCE_PATTERN.test(nonce)) {
    return { ok: false, reason: 'bad-nonce' };
  }

  const ts = parseInt(tsRaw, 10);

  if (Number.isNaN(ts) || !isFreshTimestamp(ts)) {
    return { ok: false, reason: 'bad-time' };
  }

  const device = await trustedDevicesDb.findActiveByPublicKey(publicKeyJwk);

  if (!device) {
    return { ok: false, reason: 'unknown-device' };
  }

  const bodyString = bodyToCanonicalString(request);
  const result = verifyDeviceSignature({
    publicKeyJwk: device.publicKeyJwk,
    method: request.method,
    // The raw URL the app targeted, with its query string. The app signs the
    // exact URL it calls, so matching that is what makes the check round-trip.
    path: request.url,
    ts,
    nonce,
    body: bodyString,
    signatureHex,
  });

  if (!result.ok) {
    return { ok: false, reason: 'bad-signature' };
  }

  // Only after the signature checks out, so that nobody but the device can fill the store.
  if (!nonces.remember(`${device.id}:${nonce}`)) {
    return { ok: false, reason: 'replayed' };
  }

  return { ok: true, device: { id: device.id, nickname: device.nickname } };
}

/** The value of one header, the first if it repeats, or null. @complexity O(1) */
function pickHeader(request: FastifyRequest, name: string): string | null {
  const v = request.headers[name];

  if (typeof v === 'string') return v;

  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];

  return null;
}

/** The body as the device signed it: the text, or the parsed JSON written out again. @complexity O(n) */
function bodyToCanonicalString(request: FastifyRequest): string | null {
  if (request.body === undefined || request.body === null) return null;

  if (typeof request.body === 'string') return request.body;

  // Fastify parses JSON bodies into objects. The app signs exactly what it
  // posts, as JSON.stringify output, so re-stringifying round-trips.
  return JSON.stringify(request.body);
}
