// WireGuard on Linux and Android takes the tunnel's name from the file name. A name has at
// most 15 characters, each a letter, a digit, or one of _=+.- (the Linux interface rules).
// The Mac and iOS apps show the same name.
export const TUNNEL_NAME_MAX = 15;
// Each run of characters that a tunnel name can not hold becomes one dash.
const NOT_ALLOWED = /[^a-z0-9_=+.-]+/g;
const EDGE_DASHES = /^-+|-+$/g;
const TRAILING_DASHES = /-+$/;
const PREFIX = 'idk-';
const FALLBACK = 'device';
const EXTENSION = '.conf';

/**
 * The WireGuard tunnel name for a device, such as `idk-pixel`. Every WireGuard app accepts
 * it. Used for the `.conf` download and the name the steps suggest.
 *
 * @complexity O(n) where n is the length of the device's name
 */
export function tunnelName(deviceName: string): string {
  const slug =
    deviceName
      .toLowerCase()
      .replace(NOT_ALLOWED, '-')
      .replace(EDGE_DASHES, '')
      .slice(0, TUNNEL_NAME_MAX - PREFIX.length)
      .replace(TRAILING_DASHES, '') || FALLBACK;

  return `${PREFIX}${slug}`;
}

/**
 * The file name for a device's `.conf` download, such as `idk-pixel.conf`. The WireGuard
 * app names the tunnel after the file, so the name works in every app.
 *
 * @complexity O(n) where n is the length of the device's name
 */
export function tunnelFileName(deviceName: string): string {
  return `${tunnelName(deviceName)}${EXTENSION}`;
}
