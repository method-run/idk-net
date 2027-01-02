// The road screen on the public apps door (D18 on Owner access). In the easy mode, the bare
// Duck DNS name serves this app too, but with no admin API. The door puts a mark in the page
// (server proxy/public-apps-door-road.ts), so the app knows where it is without a guess from
// the address, and without a request that could fail on the road.

const ROAD_SCREEN_META_NAME = 'idk-road-screen';

/** The trust page on the public apps door, where a device gets its key. */
export const TRUST_PAGE_PATH = '/.idk-door/trust';

/** Where the trust page sends the browser back to: the road screen. */
export const ROAD_SCREEN_PATH = '/admin/';

/**
 * True when this page came from the public apps door, so the app shows only the road screen
 * and never calls the admin API. The mark is in the saved page too, so it holds offline.
 *
 * @complexity O(1)
 */
export function isRoadOnly(doc: Document = document): boolean {
  return doc.querySelector(`meta[name="${ROAD_SCREEN_META_NAME}"]`) !== null;
}

/**
 * The trust page's address, with the way back to the road screen.
 *
 * @complexity O(1)
 */
export function trustPageUrl(): string {
  return `${TRUST_PAGE_PATH}?next=${encodeURIComponent(ROAD_SCREEN_PATH)}`;
}

/**
 * Send the browser to the trust page, which sends it back to the road screen. Used when the
 * road screen has no device key.
 *
 * @complexity O(1)
 */
export function goToTrustPage(): void {
  window.location.replace(trustPageUrl());
}
