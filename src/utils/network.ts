/**
 * Check if an IP address is in a private/local network range.
 * Used to restrict first-boot setup to local network only.
 *
 * @complexity O(1)
 */
export function isPrivateIp(ip: string): boolean {
  // Handle IPv4-mapped IPv6 addresses (::ffff:192.168.1.1)
  const normalizedIp = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  // Localhost
  if (normalizedIp === '127.0.0.1' || normalizedIp === '::1' || normalizedIp === 'localhost') {
    return true;
  }

  // Parse IPv4 octets
  const parts = normalizedIp.split('.');

  if (parts.length !== 4) {
    // IPv6 addresses other than localhost - not considered private for this check
    return false;
  }

  const octets = parts.map(Number);

  if (octets.some((o) => isNaN(o) || o < 0 || o > 255)) {
    return false;
  }

  const [first, second] = octets;

  // 10.0.0.0/8 - Private network
  if (first === 10) {
    return true;
  }

  // 172.16.0.0/12 - Private network (172.16.x.x - 172.31.x.x)
  if (first === 172 && second >= 16 && second <= 31) {
    return true;
  }

  // 192.168.0.0/16 - Private network
  if (first === 192 && second === 168) {
    return true;
  }

  // 169.254.0.0/16 - Link-local (APIPA)
  if (first === 169 && second === 254) {
    return true;
  }

  return false;
}
