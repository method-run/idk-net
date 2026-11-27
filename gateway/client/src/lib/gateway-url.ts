// The gateway URL this install talks to. The app loads from the address where you
// installed it, but sends device requests to the gateway URL kept here. You update
// it when an email or webhook says the home IP changed, so one install survives the
// node moving, with no new enrollment.

import { idbGet, idbSet } from './idb.ts';

const GATEWAY_URL_KEY = 'gateway-url';

/**
 * The configured gateway base URL, or null if not set yet (caller defaults to the
 * install origin on first run).
 * @complexity O(1)
 */
export async function getGatewayUrl(): Promise<string | null> {
  const stored = await idbGet<string>('config', GATEWAY_URL_KEY);
  return stored ?? null;
}

/**
 * Point the app at a gateway URL, with trailing slashes trimmed. Called on first run
 * with the install address, and whenever you update the address after an IP change.
 * @complexity O(1)
 */
export async function setGatewayUrl(url: string): Promise<void> {
  await idbSet('config', GATEWAY_URL_KEY, url.trim().replace(/\/+$/, ''));
}
