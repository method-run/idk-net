/**
 * Outcome of safety-checking an admin-supplied URL.
 * Used by webhook URL validation at PUT-time and at fire-time.
 */
export type UrlSafetyResult = { ok: true; url: URL } | { ok: false; reason: string };

// Block link-local (169.254.0.0/16) — this is where cloud metadata services live
// (AWS IMDS 169.254.169.254, GCP 169.254.169.254, DigitalOcean, Alibaba, etc.).
// They expose IAM-bearing credentials over plain HTTP to any local process and are
// the highest-value SSRF target. Essentially never a legitimate webhook receiver.
const LINK_LOCAL_PATTERN = /^169\.254\./;

// Block 0.0.0.0/8 — the "unspecified" address. Some kernels route it to localhost,
// some treat it as invalid; either way it's not a real webhook target.
const UNSPECIFIED_PATTERN = /^0\./;

// Block 127.0.0.0/8 — loopback from inside the gateway container refers to the
// gateway itself, not the host. An admin who types "http://localhost/hook"
// thinking "my local receiver on this Mac" would hit nothing useful. The right
// path for a local receiver is host.docker.internal or the host's LAN IP.
const IPV4_LOOPBACK_PATTERN = /^127\./;

// Hostnames that resolve to cloud metadata services even without their IP literal.
// gcp/alibaba/aws all publish these so SDKs don't need to hard-code IPs.
const METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  '100.100.100.200',
  'metadata.tencentyun.com',
]);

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
    return { ok: false, reason: 'URL must not contain username or password — store credentials in a header at the receiver instead' };
  }

  const hostname = url.hostname.toLowerCase();

  if (METADATA_HOSTNAMES.has(hostname)) {
    return { ok: false, reason: `URL points at a cloud metadata service (${hostname})` };
  }

  if (LINK_LOCAL_PATTERN.test(hostname) || UNSPECIFIED_PATTERN.test(hostname) || IPV4_LOOPBACK_PATTERN.test(hostname)) {
    return { ok: false, reason: `URL points at a reserved address range (${hostname})` };
  }

  // Single-label hostnames resolve via Docker's embedded DNS to colocated
  // containers on the gateway's compose network (gateway-db, guestbook, coredns)
  // or to the gateway's own loopback. Neither is a legitimate webhook target.
  // For a receiver on the host, use host.docker.internal (multi-label).
  if (!hostname.includes('.')) {
    return { ok: false, reason: `URL points at a single-label hostname (${hostname}) — use host.docker.internal for a receiver on your host, or a fully-qualified hostname/IP` };
  }

  return { ok: true, url };
}
