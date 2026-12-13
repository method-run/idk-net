import http from 'node:http';
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import { verifyPinnedFingerprint } from '../crypto/tls-cert.js';
import { PEER_CLIENT_TLS_OPTIONS } from '../tls/policy.js';

// Conservative ceiling for peer-RPC handshakes — slow home connections still fit,
// but a stalled handshake or non-responsive peer doesn't tie up the request forever.
const DEFAULT_TIMEOUT_MS = 10_000;

// Cap response body to prevent a malicious or misbehaving peer from OOM-ing the
// gateway. Handshake responses are tiny JSON ({"ok":true,"mutual":true}); 64 KB
// leaves headroom for future structured-error responses without unbounded growth.
const MAX_RESPONSE_BYTES = 64 * 1024;

// Per-request HTTPS agent disables connection pooling so each pinned call does
// a fresh TLS handshake. Without this, the global agent's keep-alive can return
// a pooled socket whose secureConnect already fired, causing our pin verifier to
// register a never-firing listener and skip the fingerprint check entirely.
function newSingleUseAgent(): https.Agent {
  return new https.Agent({ keepAlive: false });
}

/**
 * The name a call to a friend's node asks for: the friend's own `.idknet` name.
 * Every leaf a node's personal CA signs carries it.
 *
 * @complexity O(1)
 */
export function friendServername(hashDomain: string): string {
  return `${hashDomain}.idknet`;
}

export interface PinnedHttpRequestOptions {
  url: URL;
  method: string;
  headers: Record<string, string>;
  /**
   * When set on an HTTPS URL, pins the peer's personal CA (PEM): the TLS stack validates
   * the served leaf chains to it. Preferred over tlsFingerprint — leaves rotate (IP change,
   * renewal) without breaking the pin, since the CA is the stable trust anchor.
   */
  caCertPem?: string;
  /** Legacy leaf-fingerprint pin (skips CA validation). Used only when caCertPem is absent. */
  tlsFingerprint?: string;
  /**
   * The friend's hash domain. With a pin, the call asks for `<hash>.idknet` by name (TLS SNI),
   * at the same address, so a door that also has a Let's Encrypt certificate sends its
   * personal-CA one.
   */
  hashDomain?: string;
  /** Called when post-handshake fingerprint verification fails, before req is destroyed. */
  onPinFailure?: (err: Error) => void;
}

/**
 * Build a configured http.ClientRequest with optional fingerprint pinning attached.
 * Caller is responsible for writing the body, calling .end(), and consuming the response.
 * Shared primitive used by the outbound proxy (streams response) and pinnedRequest
 * (collects response into a string).
 *
 * @complexity O(1) plus the actual network round-trip cost
 */
export function createPinnedHttpRequest(options: PinnedHttpRequestOptions): http.ClientRequest {
  const { url, method, headers, caCertPem, tlsFingerprint, hashDomain, onPinFailure } = options;
  const useHttps = url.protocol === 'https:';
  const transport = useHttps ? https : http;
  const defaultPort = useHttps ? 443 : 80;
  // Prefer CA-pinning (rotation-proof). Fall back to legacy leaf-fingerprint pinning only
  // when the peer hasn't advertised a CA yet (un-migrated contact card).
  const caPin = useHttps && caCertPem ? caCertPem : undefined;
  const pinTo = useHttps && !caPin && tlsFingerprint ? tlsFingerprint : undefined;

  const requestOptions: https.RequestOptions = {
    hostname: url.hostname,
    port: url.port || defaultPort,
    path: url.pathname + url.search,
    method,
    headers,
    // Every HTTPS call through here goes to a friend's node: TLS 1.3, hybrid
    // post-quantum key exchange only.
    ...(useHttps ? PEER_CLIENT_TLS_OPTIONS : {}),
  };

  if ((caPin || pinTo) && hashDomain) {
    requestOptions.servername = friendServername(hashDomain);
  }

  if (caPin) {
    // Trust ONLY the peer's CA for this connection (this replaces the system roots): the
    // TLS stack rejects any leaf that doesn't chain to it. The CA pin is the identity
    // guarantee, so we skip the hostname/SAN check — a peer's SANs can lag its current
    // address, and Ed25519 request-signing is the independent second identity layer.
    requestOptions.ca = caPin;
    requestOptions.rejectUnauthorized = true;
    requestOptions.checkServerIdentity = () => undefined;
    requestOptions.agent = newSingleUseAgent();
  } else if (pinTo) {
    requestOptions.rejectUnauthorized = false;
    requestOptions.checkServerIdentity = () => undefined;
    requestOptions.agent = newSingleUseAgent();
  }

  const req = transport.request(requestOptions);

  if (pinTo) {
    req.on('socket', (socket) => {
      socket.once('secureConnect', () => {
        try {
          verifyPinnedFingerprint(socket as TLSSocket, pinTo);
        } catch (err) {
          onPinFailure?.(err as Error);
          req.destroy(err as Error);
        }
      });
    });
  }

  return req;
}

export interface PinnedRequestOptions {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body?: string;
  /** When set on an HTTPS URL, pins the peer's personal CA (PEM) — preferred over tlsFingerprint. */
  caCertPem?: string;
  /** Legacy leaf-fingerprint pin; used only when caCertPem is absent. */
  tlsFingerprint?: string;
  /** The friend's hash domain: a pinned call asks for `<hash>.idknet` by name. */
  hashDomain?: string;
  /** Hard ceiling on connect + handshake + response time. Defaults to DEFAULT_TIMEOUT_MS. */
  timeoutMs?: number;
}

export interface PinnedResponse {
  status: number;
  body: string;
}

/**
 * One-shot HTTP/HTTPS request with optional fingerprint pinning.
 * Used by peer-RPC handshake calls (invite, accept) where we have the peer's
 * cert fingerprint from their contact card and need HTTPS without a public CA.
 *
 * @complexity O(1) plus network round-trip and response body size
 */
export async function pinnedRequest(options: PinnedRequestOptions): Promise<PinnedResponse> {
  const { url, body } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<PinnedResponse>((resolve, reject) => {
    const req = createPinnedHttpRequest({
      url,
      method: options.method,
      headers: options.headers,
      caCertPem: options.caCertPem,
      tlsFingerprint: options.tlsFingerprint,
      hashDomain: options.hashDomain,
    });

    const timeoutHandle = setTimeout(() => {
      req.destroy(new Error(`pinnedRequest timeout after ${timeoutMs}ms (${url.host})`));
    }, timeoutMs);

    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      res.on('data', (chunk) => {
        totalBytes += chunk.length;

        if (totalBytes > MAX_RESPONSE_BYTES) {
          res.destroy(new Error(`pinnedRequest response exceeded ${MAX_RESPONSE_BYTES} bytes (${url.host})`));
          return;
        }

        chunks.push(chunk);
      });
      res.on('end', () => {
        clearTimeout(timeoutHandle);
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf-8'),
        });
      });
      res.on('error', (err) => {
        clearTimeout(timeoutHandle);
        reject(err);
      });
    });

    req.on('error', (err) => {
      clearTimeout(timeoutHandle);
      reject(err);
    });

    if (body) {
      req.write(body);
    }

    req.end();
  });
}
