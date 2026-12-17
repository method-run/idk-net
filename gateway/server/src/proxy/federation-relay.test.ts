import { describe, test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import {
  createActorKey,
  signCavageRequest,
  startFederationRelay,
  verifyCavageRequest,
  type ActorKey,
  type FederationRelay,
  type ReceivedRequest,
} from './test-helpers.js';

// The go/no-go harness for federation. App A (an ActivityPub instance) sends a signed
// request through the real gateways to app B. Each test names the fix (F1–F7 on
// docs/features/mastodon.md) that it checks. Mark a new red baseline `test.fails`, and
// change it to a plain `test` when the relay is fixed.

const INBOX_PATH = '/users/bob/inbox';
const ACTIVITY_JSON = 'application/activity+json';
const USER_AGENT = 'gotosocial/0.17.0 (+https://alice.idknet)';
const ONE_MB = 1024 * 1024;

const ACTIVITY = Buffer.from(
  JSON.stringify({
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: 'https://alice.idknet/users/alice/follow/1',
    type: 'Follow',
    actor: 'https://alice.idknet/users/alice',
    object: 'https://bob.idknet/users/bob',
    // Text outside ASCII, and key order and spacing that a JSON re-encode would change.
    summary: 'Grüße, 你好  ',
  }),
  'utf-8',
);

let actor: ActorKey;
let relay: FederationRelay;

beforeAll(async () => {
  actor = createActorKey('https://alice.idknet/users/alice#main-key');
  relay = await startFederationRelay();
});

afterAll(async () => {
  await relay.close();
});

beforeEach(() => {
  relay.appB.received.length = 0;
  relay.atGatewayB.length = 0;
  relay.appB.setHandler((_request, res) => {
    res.writeHead(202);
    res.end();
  });
});

/** The Host that app A uses for app B: a service label on node B. */
function appBHost(): string {
  return `${relay.serviceName}.${relay.nodeB.hashDomain}.idknet`;
}

/** An inbox POST, signed by app A the way GoToSocial signs it. */
function signedInboxPost(options: { host?: string; path?: string; body?: Buffer; date?: string } = {}) {
  const host = options.host ?? appBHost();
  const path = options.path ?? INBOX_PATH;
  const body = options.body ?? ACTIVITY;
  const signed = signCavageRequest({ actor, method: 'POST', path, host, body, date: options.date });

  return {
    method: 'POST',
    path,
    body,
    headers: {
      ...signed,
      'Content-Type': ACTIVITY_JSON,
      Accept: ACTIVITY_JSON,
      'User-Agent': USER_AGENT,
    },
  };
}

/** The one request that app B got. */
function onlyAtAppB(): ReceivedRequest {
  expect(relay.appB.received).toHaveLength(1);
  return relay.appB.received[0];
}

describe('RSA HTTP Signature fixtures', () => {
  test('a request signed with rsa-sha256 or hs2019 verifies', () => {
    for (const algorithm of ['rsa-sha256', 'hs2019'] as const) {
      const headers = signCavageRequest({
        actor,
        method: 'POST',
        path: INBOX_PATH,
        host: 'bob.idknet',
        body: ACTIVITY,
        algorithm,
      });
      const received = {
        method: 'POST',
        url: INBOX_PATH,
        headers: { host: headers.Host, date: headers.Date, digest: headers.Digest, signature: headers.Signature },
        body: ACTIVITY,
      };

      expect(headers.Signature).toContain(`algorithm="${algorithm}"`);
      expect(headers.Signature).toContain('headers="(request-target) host date digest"');
      expect(verifyCavageRequest(received, actor.publicKey)).toEqual({ valid: true });
    }
  });

  test('a changed method, path, Host, Date, or body fails', () => {
    const headers = signCavageRequest({ actor, method: 'POST', path: INBOX_PATH, host: 'bob.idknet', body: ACTIVITY });
    const good: ReceivedRequest = {
      method: 'POST',
      url: INBOX_PATH,
      headers: { host: headers.Host, date: headers.Date, digest: headers.Digest, signature: headers.Signature },
      body: ACTIVITY,
    };

    expect(verifyCavageRequest({ ...good, method: 'PUT' }, actor.publicKey)).toEqual({
      valid: false,
      reason: 'bad_signature',
    });
    expect(verifyCavageRequest({ ...good, url: '/users/eve/inbox' }, actor.publicKey).valid).toBe(false);
    expect(
      verifyCavageRequest({ ...good, headers: { ...good.headers, host: '127.0.0.1:3000' } }, actor.publicKey),
    ).toEqual({ valid: false, reason: 'bad_signature' });
    expect(
      verifyCavageRequest({ ...good, headers: { ...good.headers, date: new Date(0).toUTCString() } }, actor.publicKey)
        .valid,
    ).toBe(false);
    expect(verifyCavageRequest({ ...good, body: Buffer.from('{}') }, actor.publicKey)).toEqual({
      valid: false,
      reason: 'bad_digest',
    });
    expect(verifyCavageRequest({ ...good, headers: { host: headers.Host } }, actor.publicKey)).toEqual({
      valid: false,
      reason: 'no_signature',
    });
  });
});

describe('two hops: app A → gateway A → gateway B → app B', () => {
  test('the method, path, Content-Type, and body bytes of an inbox POST reach app B unchanged', async () => {
    const response = await relay.sendFromAppA(signedInboxPost());
    const atAppB = onlyAtAppB();

    expect(response.status).toBe(202);
    expect(atAppB.method).toBe('POST');
    expect(atAppB.url).toBe(INBOX_PATH);
    expect(atAppB.headers['content-type']).toBe(ACTIVITY_JSON);
    expect(atAppB.body.equals(ACTIVITY)).toBe(true);
  });

  test('app B gets the sender node from gateway B, and no node signature or caller x-peer-* header', async () => {
    const request = signedInboxPost();
    await relay.sendFromAppA({ ...request, headers: { ...request.headers, 'x-peer-nickname': 'mallory' } });
    const atAppB = onlyAtAppB();

    // The ingress verifies the node signatures and strips them.
    expect(atAppB.headers['x-peer-publickey']).toBe(relay.nodeA.publicKey);
    expect(atAppB.headers['x-peer-nickname']).toBe('alice');
    expect(atAppB.headers['x-idk-signature']).toBeUndefined();
    expect(atAppB.headers['x-idk-signature-pq']).toBeUndefined();
    expect(atAppB.headers['x-idk-publickey']).toBeUndefined();
  });

  // F3, outbound: gateway A copies the app's headers, so the ones the signature covers arrive.
  test('F3: gateway A passes Signature, Date, Digest, Accept, and User-Agent to gateway B verbatim', async () => {
    const request = signedInboxPost();
    await relay.sendFromAppA(request);

    expect(relay.atGatewayB).toHaveLength(1);

    const atGatewayB = relay.atGatewayB[0];

    expect(atGatewayB.headers.host).toBe(appBHost());
    expect(atGatewayB.headers.signature).toBe(request.headers.Signature);
    expect(atGatewayB.headers.date).toBe(request.headers.Date);
    expect(atGatewayB.headers.digest).toBe(request.headers.Digest);
    expect(atGatewayB.headers.accept).toBe(ACTIVITY_JSON);
    expect(atGatewayB.headers['user-agent']).toBe(USER_AGENT);
  });

  // F3, inbound: gateway B copies the friend's headers and keeps Host as the friend asked
  // for it. This test calls gateway B directly with every header present, so it checks the
  // inbound hop alone.
  test('F3: gateway B passes Host, Signature, Date, and Digest to app B verbatim', async () => {
    const request = signedInboxPost();
    const nodeHeaders = await relay.nodeA.sign('POST', INBOX_PATH, request.body.toString('utf-8'));

    const response = await relay.gatewayB.inject({
      method: 'POST',
      url: INBOX_PATH,
      headers: { ...request.headers, ...nodeHeaders },
      payload: request.body,
    });
    const atAppB = onlyAtAppB();

    expect(response.statusCode).toBe(202);
    expect(atAppB.headers.host).toBe(appBHost());
    expect(atAppB.headers.signature).toBe(request.headers.Signature);
    expect(atAppB.headers.date).toBe(request.headers.Date);
    expect(atAppB.headers.digest).toBe(request.headers.Digest);
  });

  // F3: the go/no-go check. Every byte the RSA signature covers must arrive unchanged.
  test('F3: app B gets the signed request byte for byte, and the RSA signature verifies', async () => {
    const request = signedInboxPost();
    await relay.sendFromAppA(request);
    const atAppB = onlyAtAppB();

    expect(atAppB.method).toBe(request.method);
    expect(atAppB.url).toBe(request.path);
    expect(atAppB.headers.host).toBe(request.headers.Host);
    expect(atAppB.headers.date).toBe(request.headers.Date);
    expect(atAppB.headers.digest).toBe(request.headers.Digest);
    expect(atAppB.headers.signature).toBe(request.headers.Signature);
    expect(atAppB.body.equals(request.body)).toBe(true);
    expect(verifyCavageRequest(atAppB, actor.publicKey)).toEqual({ valid: true });
  });

  // F3, GET: a friend's app fetches an actor or an outbox page with a signed GET. The
  // signature covers the path with its query string, and has no Digest.
  test('F3: a signed GET with a query string reaches app B, and the RSA signature verifies', async () => {
    const host = appBHost();
    const path = '/users/bob/outbox?page=true&min_id=01ABC';
    const signed = signCavageRequest({ actor, method: 'GET', path, host, body: null });
    await relay.sendFromAppA({ method: 'GET', path, headers: { ...signed, Accept: ACTIVITY_JSON } });
    const atAppB = onlyAtAppB();

    expect(atAppB.method).toBe('GET');
    expect(atAppB.url).toBe(path);
    expect(verifyCavageRequest(atAppB, actor.publicKey)).toEqual({ valid: true });
  });

  // F3, body: both gateways read the body as bytes, never as text, so bytes that are not
  // valid UTF-8 arrive unchanged.
  test('F3: a body that is not valid UTF-8 reaches app B byte for byte', async () => {
    const body = Buffer.from([0x7b, 0xff, 0xfe, 0x80, 0x7d]);
    await relay.sendFromAppA(signedInboxPost({ body }));

    expect(onlyAtAppB().body.equals(body)).toBe(true);
  });

  test("gateway B says the request came over HTTPS, and drops the caller's forwarding claims and cookies", async () => {
    const request = signedInboxPost();
    await relay.sendFromAppA({
      ...request,
      headers: {
        ...request.headers,
        'X-Forwarded-For': '203.0.113.9',
        'X-Forwarded-Proto': 'http',
        Cookie: 'idk_session=secret',
      },
    });
    const atAppB = onlyAtAppB();

    expect(atAppB.headers['x-forwarded-proto']).toBe('https');
    expect(atAppB.headers['x-forwarded-for']).toBeUndefined();
    expect(atAppB.headers.cookie).toBeUndefined();
    expect(verifyCavageRequest(atAppB, actor.publicKey)).toEqual({ valid: true });
  });

  test("a friend's node never reaches app B's sign-in, OAuth, client API, settings, or metrics", async () => {
    for (const path of [
      '/auth/sign_in',
      '/oauth/token',
      '/api/v1/accounts',
      '/settings/user',
      '/metrics',
      '/%61pi/v1/accounts',
    ]) {
      const response = await relay.sendFromAppA(signedInboxPost({ path }));

      expect(response.status, path).toBe(403);
    }

    expect(relay.appB.received).toHaveLength(0);
  });

  test("gateway B drops app B's set-cookie, so a friend's node never gets a session in the app", async () => {
    relay.appB.setHandler((_request, res) => {
      res.writeHead(200, { 'Content-Type': ACTIVITY_JSON, 'Set-Cookie': 'app_session=secret' });
      res.end('{}');
    });

    const nodeHeaders = await relay.nodeA.sign('GET', '/users/bob', null);
    const response = await relay.gatewayB.inject({
      method: 'GET',
      url: '/users/bob',
      headers: { host: appBHost(), ...nodeHeaders },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  test("gateway B relays app B's response bytes still encoded", async () => {
    const encoded = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0x00]);

    relay.appB.setHandler((_request, res) => {
      res.writeHead(200, { 'Content-Type': ACTIVITY_JSON, 'Content-Encoding': 'gzip' });
      res.end(encoded);
    });

    const response = await relay.sendFromAppA({ method: 'GET', path: '/users/bob', headers: { Host: appBHost() } });

    expect(response.status).toBe(200);
    expect(response.headers['content-encoding']).toBe('gzip');
    expect(response.body.equals(encoded)).toBe(true);
  });

  // F2: gateway B routes only `<service>.<hash>.idknet`. An app lives at its service name,
  // so the bare apex must never reach it. The apex falls through to the peer app's own routes.
  test('F2: an inbox POST to the apex <hash>.idknet never reaches app B', async () => {
    const response = await relay.sendFromAppA(signedInboxPost({ host: `${relay.nodeB.hashDomain}.idknet` }));

    expect(response.status).toBe(404);
    expect(relay.appB.received).toHaveLength(0);
  });

  // F4: gateway B does not route the apex, so `<hash>.idknet` + `/<service>/…` reaches the
  // `/<service>/` path proxy. Its dual auth re-encodes a JSON body (Digest breaks) and the
  // proxy strips the prefix (the path breaks). So the peer door's path proxy refuses every
  // `.idknet` name, and the request never reaches app B.
  test('F4: an apex POST to /<service>/… never reaches app B with a changed path or body', async () => {
    const path = `/${relay.serviceName}${INBOX_PATH}`;
    const request = signedInboxPost({ host: `${relay.nodeB.hashDomain}.idknet`, path });

    const response = await relay.sendFromAppA({
      ...request,
      headers: { ...request.headers, 'Content-Type': 'application/json' },
    });

    expect(response.status).toBe(404);
    expect(relay.appB.received).toHaveLength(0);
  });

  // F5 is fixed: the replay guard keys on the ML-DSA-87 signature, which is new for each
  // request. A fan-out sends the same activity twice in one second, and both must arrive.
  test('F5: two identical inbox POSTs in the same second both reach app B', async () => {
    const date = new Date().toUTCString();
    const request = signedInboxPost({ date });

    // One fixed clock, so both node signatures carry the same timestamp.
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(date) + 500);

    try {
      const first = await relay.sendFromAppA(request);
      const second = await relay.sendFromAppA(request);

      expect(first.status).toBe(202);
      expect(second.status).toBe(202);
    } finally {
      now.mockRestore();
    }

    const [signedFirst, signedSecond] = relay.nodeSignatures.slice(-2);

    // Ed25519 is deterministic: the old guard key would collide. ML-DSA-87 is not.
    expect(signedFirst['X-IDK-Signature']).toBe(signedSecond['X-IDK-Signature']);
    expect(signedFirst['X-IDK-Signature-PQ']).not.toBe(signedSecond['X-IDK-Signature-PQ']);
    expect(relay.appB.received).toHaveLength(2);
    expect(relay.appB.received[0].body.equals(relay.appB.received[1].body)).toBe(true);
  });

  // F6: gateway A refuses a request body over 1 MB. Inbox activities are small.
  test('F6: gateway A refuses a request body over 1 MB with 413', async () => {
    const body = Buffer.alloc(ONE_MB + 1, 0x20);
    const response = await relay.sendFromAppA(signedInboxPost({ body }));

    expect(response.status).toBe(413);
    expect(relay.appB.received).toHaveLength(0);
  });

  // F6: gateway A stops reading a friend's response at 10 MB and answers 502.
  test('F6: a response over 10 MB from app B gets 502 at app A', async () => {
    relay.appB.setHandler((_request, res) => {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      res.end(Buffer.alloc(11 * ONE_MB));
    });

    const response = await relay.sendFromAppA({
      method: 'GET',
      path: '/media/video.mp4',
      headers: { Host: appBHost() },
    });

    expect(response.status).toBe(502);
  });

  // F6: gateway B stops reading the app's response at 10 MB, so a hostile or broken app
  // can not use up the gateway's memory.
  test('F6: gateway B refuses a response over 10 MB from app B', async () => {
    relay.appB.setHandler((_request, res) => {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      res.end(Buffer.alloc(11 * ONE_MB));
    });

    const nodeHeaders = await relay.nodeA.sign('GET', '/media/video.mp4', null);
    const response = await relay.gatewayB.inject({
      method: 'GET',
      url: '/media/video.mp4',
      headers: { host: appBHost(), ...nodeHeaders },
    });

    expect(response.statusCode).toBe(502);
  });
});
