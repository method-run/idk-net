// services/lan-sidecar/src/handler.mjs
//
// HTTP request handler factory for the LAN sidecar. Split from server.mjs so
// tests can import the factory without the server's env-var checks and bind.

import { isLanCaller, detectLanIp } from './lib.mjs';
import { networkInterfaces } from 'node:os';

/**
 * Build the request handler with fixed config. The returned function has the
 * shape `(req, res) => void`, so it plugs into node:http.
 *
 * Behavior:
 *   - GET /lan-ip from a LAN caller: 200 with `{ip}`, the host's LAN IPv4
 *   - Anything else (other path or method, or a non-LAN source): 404 with no body
 *
 * The non-LAN response is the same as "this endpoint does not exist", so a
 * public scanner cannot tell the two apart.
 */
export function createHandler({ lanCidrs, log = console, getInterfaces = networkInterfaces }) {
  return function handle(req, res) {
    const sourceIp = req.socket?.remoteAddress ?? '';

    if (req.method !== 'GET' || req.url !== '/lan-ip') {
      res.statusCode = 404;
      res.end();
      return;
    }

    const check = isLanCaller(sourceIp, lanCidrs);

    if (!check.ok) {
      log.warn?.(`[lan-sidecar] rejected non-LAN caller: ${sourceIp}`);
      res.statusCode = 404;
      res.end();
      return;
    }

    // The gateway reads this at boot and puts the address in its served certificate.
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ip: detectLanIp(getInterfaces()) }));
  };
}
