// What both proxy directions share: which headers cross a hop, how a body is read, and how
// a request is sent and its response read under a timeout and a size cap.
import type http from 'node:http';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { collectBodyBytes } from './body.js';

/** The largest request body the relay reads (1 MB). A larger body gets 413. */
export const RELAY_MAX_REQUEST_BYTES = 1024 * 1024;

/**
 * The largest response the relay reads (10 MB), in both directions. A larger one gets 502.
 * The relay holds the whole response in memory, so a hostile or broken upstream must not
 * be able to use up the gateway's memory.
 */
export const RELAY_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/**
 * The most characters of a path that a call line keeps. A caller picks the path, so without
 * a cut a long path makes a long line for each call.
 */
export const LOGGED_PATH_MAX_CHARS = 256;

/**
 * The path of a request target, as a door's call line shows it: no query, because a query
 * can hold data that the log must not keep, and cut to LOGGED_PATH_MAX_CHARS characters.
 * Used by the inbound router and the egress door.
 *
 * @complexity O(n) where n is the length of the target
 */
export function pathForLog(url: string): string {
  return url.split('?')[0].slice(0, LOGGED_PATH_MAX_CHARS);
}

/** The prefix of the headers that name the sending friend. Only the ingress sets them. */
export const PEER_HEADER_PREFIX = 'x-peer-';

// Hop-by-hop headers (RFC 9110 §7.6.1): they describe one connection, not the request,
// so a proxy never forwards them. `proxy-connection` is the old non-standard form.
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

// The friend policy is a deny list, not an allow list: an app's HTTP Signature can cover
// any header (the `headers=` list in `Signature` is the app's choice), so every header the
// app sent must arrive unchanged. The deny list holds only the headers the relay owns:
//   host: each direction sets it itself.
//   content-length: the relay sets it from the bytes it sends.
//   expect: the gateway already read the whole body, so `100-continue` means nothing upstream.
//   cookie: a node-to-node call carries no browser session. This also keeps `idk_session`
//     away from a friend's node and away from the app.
//   forwarded, x-real-ip: only the ingress says how the request arrived.
//   x-http-method-override, x-method-override: Rack and Express apps act on these in place
//     of the method. The node signature and the app's signature cover the method, so an
//     override would let a signed GET act as a DELETE.
//   x-original-url, x-rewrite-url: some servers act on these in place of the path, which
//     the signatures cover, and which the refuse list checks.
const FRIEND_OWNED_HEADERS = new Set([
  'host',
  'content-length',
  'expect',
  'cookie',
  'forwarded',
  'x-real-ip',
  'x-http-method-override',
  'x-method-override',
  'x-original-url',
  'x-rewrite-url',
]);

// Header prefixes the relay owns on a friend's call:
//   x-idk-*: the node signatures. Only the outbound proxy sets them, and the ingress
//     removes them after it checks them.
//   x-peer-*: the sending friend. Only the ingress sets them, after it checks the signatures.
//   x-forwarded-*: only the ingress says how the request arrived.
// A caller can neither inject nor override any of them.
const FRIEND_OWNED_PREFIXES = ['x-idk-', PEER_HEADER_PREFIX, 'x-forwarded-'];

// The status the relay gives when an upstream response has no status code (Node sets one
// on every parsed response, so this is a guard, not a path we expect).
const MISSING_STATUS_FALLBACK = 502;

/**
 * The header names that a message's `Connection` header marks as hop-by-hop.
 *
 * @complexity O(n) where n is the length of the Connection header
 */
function _connectionTokens(headers: http.IncomingHttpHeaders): Set<string> {
  const value = headers.connection;
  const joined = Array.isArray(value) ? value.join(',') : (value ?? '');

  return new Set(
    joined
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Copy a message's headers without hop-by-hop headers, the ones its `Connection` header
 * names, and `strip`. This is the rule every proxy hop needs, whoever the caller is.
 * Used for responses in both directions, and by friendRequestHeaders.
 *
 * @complexity O(h) where h is the number of headers
 */
export function withoutHopByHop(
  headers: http.IncomingHttpHeaders,
  /** More header names (lower case) to drop. */
  strip: ReadonlySet<string> = new Set(),
): Record<string, string | string[]> {
  const connectionTokens = _connectionTokens(headers);
  const result: Record<string, string | string[]> = {};

  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();

    if (value === undefined) continue;
    if (HOP_BY_HOP_HEADERS.has(key) || connectionTokens.has(key) || strip.has(key)) continue;

    result[key] = value;
  }

  return result;
}

/**
 * Copy the headers of a call between friends' nodes for the next hop, byte for byte.
 * It drops hop-by-hop headers and every header the relay owns on a friend's call (see
 * FRIEND_OWNED_HEADERS): cookies, forwarding claims, method overrides, node signatures,
 * and `x-peer-*`. The caller adds Host, the node signatures, or `x-peer-*` after this,
 * so a caller's copy never wins. Only for calls between nodes: a route for your own
 * devices needs the app's cookies, so it must use a policy of its own.
 * Used by the outbound proxy and the inbound router, so an app's HTTP Signature survives.
 *
 * @complexity O(h) where h is the number of headers
 */
export function friendRequestHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(withoutHopByHop(headers, FRIEND_OWNED_HEADERS))) {
    if (FRIEND_OWNED_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;

    // Node joins repeated request headers with ", " already; only set-cookie stays a list.
    result[key] = Array.isArray(value) ? value.join(', ') : value;
  }

  return result;
}

/**
 * Read a relayed request's body as raw bytes, or null for GET and HEAD. Answers 413 when
 * the body is larger than `maxBytes`, and then returns 'replied'. The bytes are never
 * decoded, because the node signature and the app's Digest cover them exactly.
 * Used by both proxy directions.
 *
 * @complexity O(n) where n is body length
 */
export async function readRelayBody(
  request: FastifyRequest,
  reply: FastifyReply,
  maxBytes: number,
): Promise<Buffer | null | 'replied'> {
  if (request.method === 'GET' || request.method === 'HEAD') return null;

  try {
    return await collectBodyBytes(request.raw, maxBytes);
  } catch {
    reply.status(413).send({ error: 'Request body too large' });
    return 'replied';
  }
}

/**
 * Send a buffered upstream response to the caller: the status, the headers without
 * hop-by-hop headers and `strip`, and the raw bytes, still encoded.
 * Used by both proxy directions.
 *
 * @complexity O(h) where h is the number of headers, plus the send
 */
export function sendRelayedResponse(
  reply: FastifyReply,
  response: BufferedResponse,
  /** More header names (lower case) to drop. */
  strip: ReadonlySet<string>,
): FastifyReply {
  reply.status(response.statusCode);
  reply.headers(withoutHopByHop(response.headers, strip));

  return reply.send(response.body);
}

/**
 * An abort signal that fires when the caller leaves before the gateway answers, or that
 * is already aborted when the caller has left. Pass it to sendBuffered, so the gateway stops the upstream call that nobody waits for.
 *
 * @complexity O(1)
 */
export function abortWhenCallerLeaves(res: http.ServerResponse): AbortSignal {
  const controller = new AbortController();

  // The caller may have left already, while the gateway read the body or checked the
  // signatures. Then 'close' has fired, so abort now: the call never reaches the app.
  if (res.destroyed && !res.writableEnded) {
    controller.abort();
    return controller.signal;
  }

  res.once('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  return controller.signal;
}

/** A response read whole into memory. */
export interface BufferedResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** The limits on one relayed call. */
export interface RelayLimits {
  /** Give up when the socket does not connect in this time. Omit for no connect limit. */
  connectTimeoutMs?: number;
  /** Give up when the whole call takes longer than this. */
  timeoutMs: number;
  /** Give up when the response body is larger than this. */
  maxResponseBytes: number;
  /** Names the other end in error messages, such as "peer" or "service". */
  label: string;
  /** Stops the call when it fires, for example when the caller leaves. */
  signal?: AbortSignal;
}

/**
 * Send a request with its body, and read the whole response under a timeout and a size cap.
 * Without the timeout a silent upstream holds the handler open forever. Without the cap a
 * hostile upstream can use up the gateway's memory. Rejects on network error, timeout, an
 * oversize response, or an abort; the error message says which.
 * Used by the outbound proxy (to a friend's node) and the inbound router (to a local app).
 *
 * @complexity O(n) where n is response size, plus the network round-trip
 */
export function sendBuffered(
  req: http.ClientRequest,
  /** Null sends no body. The bytes go out as they are. */
  body: Buffer | null,
  limits: RelayLimits,
): Promise<BufferedResponse> {
  const { connectTimeoutMs, timeoutMs, maxResponseBytes, label, signal } = limits;

  return new Promise<BufferedResponse>((resolve, reject) => {
    const onAbort = () => req.destroy(new Error(`${label} request stopped: the caller left`));

    // An unreachable upstream fails fast; a slow upstream that did connect gets the full time.
    const connectTimeout =
      connectTimeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            req.destroy(new Error(`${label} did not connect within ${connectTimeoutMs}ms`));
          }, connectTimeoutMs);

    const timeout = setTimeout(() => {
      req.destroy(new Error(`${label} request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const settle = () => {
      clearTimeout(connectTimeout);
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    };

    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener('abort', onAbort, { once: true });
    }

    req.on('socket', (socket) => {
      if (!socket.connecting) {
        clearTimeout(connectTimeout);
        return;
      }

      socket.once('connect', () => clearTimeout(connectTimeout));
    });

    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      let total = 0;

      res.on('data', (chunk: Buffer) => {
        total += chunk.length;

        if (total > maxResponseBytes) {
          res.destroy(new Error(`${label} response exceeded ${maxResponseBytes} bytes`));
          return;
        }

        chunks.push(chunk);
      });

      res.on('end', () => {
        settle();
        resolve({
          statusCode: res.statusCode ?? MISSING_STATUS_FALLBACK,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });

      res.on('error', (err) => {
        settle();
        reject(err);
      });

      // A response cut off mid-body does not always emit 'error'. The first settle wins,
      // so this changes nothing when 'end' or 'error' came first.
      res.on('close', () => {
        if (res.complete) return;

        settle();
        reject(new Error(`${label} response closed before its end`));
      });
    });

    req.on('error', (err) => {
      settle();
      reject(err);
    });

    req.end(body ?? undefined);
  });
}

// Implementation details exposed for unit testing
export const _test = { connectionTokens: _connectionTokens };
