/**
 * Leave the app for another page, such as a service on the node's public door. A module of
 * its own so tests can replace it.
 *
 * @complexity O(1)
 */
export function navigateTo(url: string): void {
  window.location.assign(url);
}
