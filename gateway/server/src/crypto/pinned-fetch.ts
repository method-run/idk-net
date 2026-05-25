import http from 'node:http';
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import { verifyPinnedFingerprint } from './tls-cert.js';

export interface PinnedRequestOptions {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body?: string;
  /** When set on an HTTPS URL, pins the leaf cert fingerprint and skips CA validation. */
  tlsFingerprint?: string | null;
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
  const { url, method, headers, body, tlsFingerprint } = options;
  const useHttps = url.protocol === 'https:';
  const transport = useHttps ? https : http;
  const defaultPort = useHttps ? 443 : 80;
  const pinTo = useHttps && tlsFingerprint ? tlsFingerprint : null;

  const requestOptions: https.RequestOptions = {
    hostname: url.hostname,
    port: url.port || defaultPort,
    path: url.pathname + url.search,
    method,
    headers,
  };

  if (pinTo) {
    requestOptions.rejectUnauthorized = false;
    requestOptions.checkServerIdentity = () => undefined;
  }

  return new Promise<PinnedResponse>((resolve, reject) => {
    const req = transport.request(requestOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf-8'),
        });
      });
      res.on('error', reject);
    });

    if (pinTo) {
      req.on('socket', (socket) => {
        socket.once('secureConnect', () => {
          try {
            verifyPinnedFingerprint(socket as TLSSocket, pinTo);
          } catch (err) {
            req.destroy(err as Error);
          }
        });
      });
    }

    req.on('error', reject);

    if (body) {
      req.write(body);
    }

    req.end();
  });
}
