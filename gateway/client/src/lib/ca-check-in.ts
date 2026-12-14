import { deviceFetch } from './device-rpc.ts';

/**
 * Run the CA test: a signed request to the app's own address, the admin door. That door
 * sends only the current CA's chain, so the request arrives only when this device trusts
 * the current CA, and the node then records it. One request is both the test and the
 * report. Skipped on a Duck DNS address, where Let's Encrypt, not the CA, makes the page
 * trusted. Called once when the app starts with a device key.
 *
 * @complexity O(1) plus one HTTPS round-trip
 */
export async function checkInCa(
  keyPair: CryptoKeyPair,
  /** The app's own address. Defaults to this page's. */
  page: { origin: string; hostname: string } = window.location,
): Promise<boolean> {
  if (page.hostname.endsWith('.duckdns.org')) return false;

  try {
    const res = await deviceFetch(page.origin, keyPair, 'POST', '/device-rpc/ca-check', null);
    return res.ok;
  } catch {
    // Not at home, or this device does not trust the current CA: it stays on "not yet".
    return false;
  }
}
