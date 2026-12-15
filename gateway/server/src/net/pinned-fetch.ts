import http from 'node:http';
import https from 'node:https';
import { PEER_CLIENT_TLS_OPTIONS } from '../tls/policy.js';
import { nodeLeafName } from '../proxy/idknet-host.js';

// Conservative ceiling for peer-RPC handshakes — slow home connections still fit,
// but a stalled handshake or non-responsive peer doesn't tie up the request forever.
const DEFAULT_TIMEOUT_MS = 10_000;

// Cap response body to prevent a malicious or misbehaving peer from OOM-ing the
// gateway. Handshake responses are tiny JSON ({"ok":true,"mutual":true}); 64 KB
// leaves headroom for future structured-error responses without unbounded growth.
const MAX_RESPONSE_BYTES = 64 * 1024;

// Per-request HTTPS agent: no connection pooling, so a pinned call never reuses a socket
// that was opened with other trust settings.
function newSingleUseAgent(): https.Agent {
  return new https.Agent({ keepAlive: false });
}

/**
 * The name a call to a friend's node asks for: `node.<hash>.idknet`.
 * The door sends its node leaf (ML-DSA-87) only for this name.
 *
 * @complexity O(1)
 */
export function friendServername(hashDomain: string): string {
  return nodeLeafName(hashDomain);
}

export interface PinnedHttpRequestOptions {
  url: URL;
  method: string;
  headers: Record<string, string>;
  /**
   * The friend's node CA (ML-DSA-87, PEM), from their card. On an HTTPS URL, the call trusts
   * only this CA, and asks for `node.<hash>.idknet` by name, so the door sends its node leaf.
   * Needs hashDomain.
   */
  nodeCaPem?: string;
  /** The friend's hash domain: the name the call asks for, and the name the leaf must carry. */
  hashDomain?: string;
  /**
   * Accept any certificate. Only for the card fetch after a scan: the node checks the card
   * against the scanned node code, so the certificate adds nothing there.
   */
  unverified?: boolean;
}

/**
 * Build a configured http.ClientRequest, pinned to a friend's node CA when one is given.
 * Caller is responsible for writing the body, calling .end(), and consuming the response.
 * Shared primitive used by the outbound proxy (streams response) and pinnedRequest
 * (collects response into a string).
 *
 * @complexity O(1) plus the actual network round-trip cost
 */
export function createPinnedHttpRequest(options: PinnedHttpRequestOptions): http.ClientRequest {
  const { url, method, headers, nodeCaPem, hashDomain, unverified } = options;
  const useHttps = url.protocol === 'https:';
  const transport = useHttps ? https : http;
  const defaultPort = useHttps ? 443 : 80;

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

  if (useHttps && nodeCaPem) {
    if (!hashDomain) throw new Error("A call pinned to a node CA needs the friend's hash domain");

    // Trust ONLY the friend's node CA (this replaces the system roots). The TLS stack checks
    // the chain and that the leaf is for `node.<hash>.idknet`, the name the call asks for.
    requestOptions.servername = friendServername(hashDomain);
    requestOptions.ca = nodeCaPem;
    requestOptions.rejectUnauthorized = true;
    requestOptions.agent = newSingleUseAgent();
  } else if (useHttps && unverified) {
    requestOptions.rejectUnauthorized = false;
    requestOptions.checkServerIdentity = () => undefined;
    requestOptions.agent = newSingleUseAgent();
  }

  return transport.request(requestOptions);
}

export interface PinnedRequestOptions {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body?: string;
  /** The friend's node CA (PEM). See PinnedHttpRequestOptions. */
  nodeCaPem?: string;
  /** The friend's hash domain: a pinned call asks for `node.<hash>.idknet` by name. */
  hashDomain?: string;
  /** Accept any certificate. Only for the card fetch after a scan. */
  unverified?: boolean;
  /** Hard ceiling on connect + handshake + response time. Defaults to DEFAULT_TIMEOUT_MS. */
  timeoutMs?: number;
}

export interface PinnedResponse {
  status: number;
  body: string;
}

/**
 * One-shot HTTP/HTTPS request with optional fingerprint pinning.
 * Used by peer-RPC calls (card fetch, invite, card update), pinned to the friend's node CA
 * from their card.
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
      nodeCaPem: options.nodeCaPem,
      hashDomain: options.hashDomain,
      unverified: options.unverified,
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
