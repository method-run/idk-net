import { isLoopbackLinkLocalOrUnspecified } from './ip-classify.js';

/**
 * Outcome of safety-checking an admin-supplied URL.
 * Used by webhook URL validation at PUT-time and at fire-time.
 */
export type UrlSafetyResult = { ok: true; url: URL } | { ok: false; reason: string };

// Loopback / link-local / unspecified are blocked via isLoopbackLinkLocalOrUnspecified
// below (IPv4, IPv6, and IPv4-mapped) — link-local (169.254.x, fe80::/10) is where
// cloud metadata services expose IAM credentials over plain HTTP, the highest-value
// SSRF target. We do this with an IP classifier rather than IPv4-only regexes so a
// bracketed IPv6 literal (e.g. [::ffff:169.254.169.254]) can't slip past. RFC1918 and
// IPv6 ULA are intentionally NOT blocked here — a webhook may target a LAN device.

// Hostnames that resolve to cloud metadata services even without their IP literal.
// gcp/alibaba/aws all publish these so SDKs don't need to hard-code IPs.
const METADATA_HOSTNAMES = new Set(['metadata.google.internal', '100.100.100.200', 'metadata.tencentyun.com']);

/**
 * Validate a webhook URL: must parse, must be http/https, must not embed
 * credentials in the userinfo component, must not point at any address the
 * gateway container shouldn't be POSTing to.
 *
 * Policy is tuned for the Docker container context where the gateway runs:
 *   - Loopback inside the container ≠ the admin's host; an admin who wants a
 *     local receiver should use host.docker.internal or a LAN IP.
 *   - Single-label hostnames (no dots) resolve via Docker's embedded DNS to
 *     colocated container services (gateway-db, guestbook, coredns) — never
 *     legitimate webhook targets.
 *   - Cloud metadata services hand out IAM credentials over plain HTTP.
 *
 * Allowed: multi-label hostnames (host.docker.internal, public domains),
 * RFC1918 IPs (LAN dashboards/NAS), public IPs.
 *
 * Used at PUT-time for input validation AND at fire-time to defend against
 * DNS-rebinding where a hostname resolves to a different IP than at config time.
 *
 * @complexity O(1)
 */
export function validateWebhookUrl(raw: string): UrlSafetyResult {
  // Reject control characters before URL parsing — WHATWG silently strips them,
  // which could otherwise be used to smuggle log-injection payloads through.
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    return { ok: false, reason: 'URL contains control characters' };
  }

  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'Invalid URL' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'URL must use http or https' };
  }

  // Reject embedded credentials. `https://user:secret@host/` would leak the
  // credentials as a Basic auth header on every fire AND persist them in our DB.
  // The host part of these URLs is also surprising — `https://attacker.com@127.0.0.1/`
  // parses to hostname 127.0.0.1, which is a quiet SSRF disguise.
  if (url.username || url.password) {
    return {
      ok: false,
      reason: 'URL must not contain username or password — store credentials in a header at the receiver instead',
    };
  }

  const hostname = url.hostname.toLowerCase();

  if (METADATA_HOSTNAMES.has(hostname)) {
    return { ok: false, reason: `URL points at a cloud metadata service (${hostname})` };
  }

  // Explicit, IPv6-aware block for loopback / link-local (metadata) / unspecified —
  // works whether hostname is an IPv4 literal, a bracketed IPv6 literal, or an
  // IPv4-mapped IPv6 form. RFC1918 / ULA fall through (LAN webhook targets are allowed).
  if (isLoopbackLinkLocalOrUnspecified(hostname)) {
    return { ok: false, reason: `URL points at a loopback, link-local, or unspecified address (${hostname})` };
  }

  // Single-label hostnames resolve via Docker's embedded DNS to colocated
  // containers on the gateway's compose network (gateway-db, guestbook, coredns)
  // or to the gateway's own loopback. Neither is a legitimate webhook target.
  // For a receiver on the host, use host.docker.internal (multi-label).
  if (!hostname.includes('.')) {
    return {
      ok: false,
      reason: `URL points at a single-label hostname (${hostname}) — use host.docker.internal for a receiver on your host, or a fully-qualified hostname/IP`,
    };
  }

  return { ok: true, url };
}
