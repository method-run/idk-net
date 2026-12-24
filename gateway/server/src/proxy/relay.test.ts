import http from 'node:http';
import { test, expect } from 'vitest';
import { LOGGED_PATH_MAX_CHARS, friendRequestHeaders, pathForLog, sendBuffered, withoutHopByHop } from './relay.js';

test('a call line shows the path with no query, cut to 256 characters', () => {
  expect(LOGGED_PATH_MAX_CHARS).toBe(256);
  expect(pathForLog('/users/alice?token=secret')).toBe('/users/alice');
  expect(pathForLog(`/${'a'.repeat(1000)}?q=1`)).toBe(`/${'a'.repeat(255)}`);
});

test('friendRequestHeaders keeps the headers an HTTP Signature covers, byte for byte', () => {
  const headers = friendRequestHeaders({
    signature: 'keyId="k",headers="(request-target) host date digest",signature="s"',
    date: 'Wed, 16 Dec 2026 10:00:00 GMT',
    digest: 'SHA-256=abc=',
    accept: 'application/activity+json',
    'content-type': 'application/activity+json',
    'user-agent': 'gotosocial/0.17.0',
    authorization: 'Signature keyId="k"',
  });

  expect(headers).toEqual({
    signature: 'keyId="k",headers="(request-target) host date digest",signature="s"',
    date: 'Wed, 16 Dec 2026 10:00:00 GMT',
    digest: 'SHA-256=abc=',
    accept: 'application/activity+json',
    'content-type': 'application/activity+json',
    'user-agent': 'gotosocial/0.17.0',
    authorization: 'Signature keyId="k"',
  });
});

test('friendRequestHeaders drops hop-by-hop headers and the headers the relay owns', () => {
  const headers = friendRequestHeaders({
    host: 'social.abcd1234.idknet',
    'content-length': '12',
    connection: 'keep-alive, X-Secret-Hop',
    'keep-alive': 'timeout=5',
    'transfer-encoding': 'chunked',
    upgrade: 'websocket',
    te: 'trailers',
    trailer: 'x-checksum',
    'proxy-authorization': 'Basic abc',
    'proxy-connection': 'keep-alive',
    'x-secret-hop': 'one hop only',
    expect: '100-continue',
    cookie: 'idk_session=secret; other=1',
    forwarded: 'for=203.0.113.9',
    'x-forwarded-for': '203.0.113.9',
    'x-forwarded-proto': 'http',
    'x-real-ip': '203.0.113.9',
    'x-idk-signature': 'forged',
    'x-idk-signature-pq': 'forged',
    'x-idk-publickey': 'forged',
    'x-peer-publickey': 'forged',
    'x-peer-nickname': 'mallory',
    'x-http-method-override': 'DELETE',
    'x-method-override': 'DELETE',
    'x-original-url': '/api/v1/admin',
    'x-rewrite-url': '/api/v1/admin',
    accept: 'application/activity+json',
  });

  expect(headers).toEqual({ accept: 'application/activity+json' });
});

test('withoutHopByHop drops hop-by-hop headers, the ones Connection names, and the given set', () => {
  const headers = withoutHopByHop(
    {
      'content-type': 'video/mp4',
      'content-encoding': 'gzip',
      'content-length': '99',
      'transfer-encoding': 'chunked',
      connection: 'x-hop',
      'x-hop': 'one hop only',
      'set-cookie': ['a=1', 'b=2'],
    },
    new Set(['content-length']),
  );

  expect(headers).toEqual({ 'content-type': 'video/mp4', 'content-encoding': 'gzip', 'set-cookie': ['a=1', 'b=2'] });
});

test('withoutHopByHop keeps cookies, so a policy for your own devices can build on it', () => {
  expect(withoutHopByHop({ cookie: 'app_session=1', connection: 'close' })).toEqual({ cookie: 'app_session=1' });
});

test('sendBuffered stops the upstream call when the caller leaves', async () => {
  let upstreamClosed: () => void = () => {};
  const closed = new Promise<void>((resolve) => {
    upstreamClosed = resolve;
  });

  let upstreamGotRequest: () => void = () => {};
  const gotRequest = new Promise<void>((resolve) => {
    upstreamGotRequest = resolve;
  });

  // An upstream that never answers, and tells when it has the request and when its caller
  // hangs up.
  const server = http.createServer((req) => {
    req.socket.on('close', () => upstreamClosed());
    upstreamGotRequest();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address() as { port: number };
  const controller = new AbortController();
  const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: '/' });
  const pending = sendBuffered(req, null, {
    timeoutMs: 10_000,
    maxResponseBytes: 1024,
    label: 'service',
    signal: controller.signal,
  });

  // Leave only after the upstream has the request. A fixed wait raced it under load: the
  // caller left first, the upstream never saw a request, and the test waited until its time-out.
  void gotRequest.then(() => controller.abort());

  try {
    await expect(pending).rejects.toThrow(/caller left/);
    await closed;
  } finally {
    server.close();
  }
});
