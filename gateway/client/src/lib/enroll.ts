import { createDeviceKey, exportPublicJwk, clearDeviceKey } from './device-key.ts';
import { setGatewayUrl } from './gateway-url.ts';

// Enrolling the device you are holding. The enroll page and the "Trust this device"
// button in Settings both call this, so the two follow the same steps.

export type EnrollResult = { ok: true } | { ok: false; error: string };

/**
 * Make this device's non-extractable key and redeem an enrollment code with it. On
 * success, point the device at the node's public address. On failure, forget the key
 * just made, so no stray key is left behind.
 *
 * @complexity O(1) plus key generation and two network round trips
 */
export async function enrollThisDevice(code: string, nickname: string): Promise<EnrollResult> {
  const keyPair = await createDeviceKey();

  try {
    const publicKeyJwk = await exportPublicJwk(keyPair);
    const res = await fetch('/identity/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim(), nickname: nickname.trim(), publicKeyJwk }),
    });

    if (!res.ok) {
      await clearDeviceKey(); // do not keep a key the node never accepted
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error ?? 'Enrollment failed.' };
    }
  } catch {
    await clearDeviceKey();
    return { ok: false, error: 'Enrollment failed.' };
  }

  await pointAtPublicAddress();
  return { ok: true };
}

/**
 * Save the node's public address as this device's home address. Best effort: if the
 * fetch fails, the road screen falls back to the node's public address on its own.
 *
 * @complexity O(1) network round trip
 */
async function pointAtPublicAddress(): Promise<void> {
  try {
    const identity = (await (await fetch('/identity')).json()) as { contactCard?: { endpoints?: string[] } };
    const endpoint = identity.contactCard?.endpoints?.[0];

    if (endpoint) await setGatewayUrl(endpoint);
  } catch {
    // The road screen's default home address covers it.
  }
}
