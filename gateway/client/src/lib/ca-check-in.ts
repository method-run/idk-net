import { deviceFetch } from './device-rpc.ts';

/**
 * Run the CA test: a signed request to the app's own address, the admin door. At an IP
 * address the door sends only the current CA's chain, so the request arrives only when this
 * device trusts the current CA, and the node records it. At a Duck DNS address in the easy
 * mode the door sends Let's Encrypt, and the node records that this app does not need the
 * CA. Called once when the app starts with a device key.
 *
 * @complexity O(1) plus one HTTPS round-trip
 */
export async function checkInCa(
  keyPair: CryptoKeyPair,
  /** The app's own address. Defaults to this page's. */
  origin: string = window.location.origin,
): Promise<boolean> {
  try {
    const res = await deviceFetch(origin, keyPair, 'POST', '/device-rpc/ca-check', null);
    return res.ok;
  } catch {
    // Not at home, or this device does not trust the current CA: it stays on "not yet".
    return false;
  }
}
