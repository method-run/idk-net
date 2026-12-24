import http from 'node:http';
import { createHash, createSign, createVerify, generateKeyPairSync, type KeyObject } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildPeerApp } from '../app.js';
import { createCallLimits, inboundCallLimits, type CallLimits, type CallLimitsOptions } from './call-limits.js';
import { createMockServicesDb, createMockTrustStoreDb, createMockTrustedDevicesDb } from '../db/test-helpers.js';
import { createTestNode, type TestNode } from '../crypto/test-helpers.js';
import type { SignedHeaders } from '../crypto/signing.js';
import { createIdentityService, type IdentityDb, type IdentityService } from '../identity/service.js';

// The headers that GoToSocial and Mastodon sign on a POST, in their order.
const POST_SIGNED_HEADERS = ['(request-target)', 'host', 'date', 'digest'];
const GET_SIGNED_HEADERS = ['(request-target)', 'host', 'date'];
const ACTOR_KEY_BITS = 2048;
const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

/** An ActivityPub actor's RSA key pair, as an instance keeps it. */
export interface ActorKey {
  keyId: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
}

/**
 * Make an RSA actor key, like the one each GoToSocial or Mastodon account has.
 * Used by the federation relay tests to sign requests the way an instance does.
 *
 * @complexity O(1) plus one RSA-2048 key generation (about 50 ms)
 */
export function createActorKey(keyId: string): ActorKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: ACTOR_KEY_BITS });
  return { keyId, privateKey, publicKey };
}

/**
 * The `Digest` header value for a body: `SHA-256=<base64>`, over the raw bytes.
 *
 * @complexity O(n) where n is body length
 */
export function digestHeader(body: Buffer): string {
  return `SHA-256=${createHash('sha256').update(body).digest('base64')}`;
}

/**
 * Build the cavage-draft signing string from the request parts that the app sees.
 *
 * @complexity O(h) where h is the number of signed headers
 */
function signingString(
  signedHeaders: string[],
  method: string,
  path: string,
  /** Header names in lower case. */
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const lines: string[] = [];

  for (const name of signedHeaders) {
    if (name === '(request-target)') {
      lines.push(`(request-target): ${method.toLowerCase()} ${path}`);
      continue;
    }

    const value = headers[name];

    if (value === undefined) return null;

    lines.push(`${name}: ${Array.isArray(value) ? value.join(', ') : value}`);
  }

  return lines.join('\n');
}

/** What an instance puts on a federation request it sends. */
export interface CavageSignOptions {
  actor: ActorKey;
  method: string;
  path: string;
  host: string;
  /** Defaults to now. */
  date?: string;
  /** Null for GET. */
  body: Buffer | null;
  /** GoToSocial sends `hs2019`; older Mastodon sends `rsa-sha256`. Both mean RSA-SHA256 here. */
  algorithm?: 'rsa-sha256' | 'hs2019';
}

/** The headers an instance sends with a signed request. */
export interface CavageHeaders {
  Host: string;
  Date: string;
  Signature: string;
  /** Only when there is a body. */
  Digest?: string;
  [name: string]: string | undefined;
}

/**
 * Sign a request with a cavage-draft HTTP Signature, the way GoToSocial and Mastodon do.
 * Returns the headers to send: Host, Date, Signature, and Digest when there is a body.
 * Used by the federation relay tests as app A.
 *
 * @complexity O(n) where n is body length, plus one RSA signature
 */
export function signCavageRequest(options: CavageSignOptions): CavageHeaders {
  const { actor, method, path, host, body, algorithm = 'rsa-sha256' } = options;
  const date = options.date ?? new Date().toUTCString();
  const headers: Record<string, string> = { host, date };
  const signedHeaders = body ? POST_SIGNED_HEADERS : GET_SIGNED_HEADERS;

  if (body) headers.digest = digestHeader(body);

  const toSign = signingString(signedHeaders, method, path, headers) as string;
  const signature = createSign('sha256').update(toSign).sign(actor.privateKey, 'base64');

  const result: CavageHeaders = {
    Host: host,
    Date: date,
    Signature:
      `keyId="${actor.keyId}",algorithm="${algorithm}",` +
      `headers="${signedHeaders.join(' ')}",signature="${signature}"`,
  };

  if (headers.digest) result.Digest = headers.digest;

  return result;
}

/** Why a cavage signature check failed. */
export type CavageFailure = 'no_signature' | 'bad_signature_header' | 'missing_header' | 'bad_digest' | 'bad_signature';

/** What app B saw: the parts a cavage verifier reads. */
export interface ReceivedRequest {
  method: string;
  /** The request target as sent: path and query. */
  url: string;
  /** Header names in lower case, as Node gives them. */
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/**
 * Check a cavage-draft HTTP Signature and its Digest, the way the receiving instance does.
 * Used by the federation relay tests as app B.
 *
 * @complexity O(n) where n is body length, plus one RSA verification
 */
export function verifyCavageRequest(
  request: ReceivedRequest,
  publicKey: KeyObject,
): { valid: true } | { valid: false; reason: CavageFailure } {
  const header = request.headers.signature;

  if (typeof header !== 'string') return { valid: false, reason: 'no_signature' };

  const params = Object.fromEntries(
    [...header.matchAll(/(\w+)="([^"]*)"/g)].map((match) => [match[1], match[2]] as const),
  );

  if (!params.headers || !params.signature) return { valid: false, reason: 'bad_signature_header' };

  const signedHeaders = params.headers.split(' ');

  if (signedHeaders.includes('digest')) {
    if (request.headers.digest !== digestHeader(request.body)) return { valid: false, reason: 'bad_digest' };
  }

  const toVerify = signingString(signedHeaders, request.method, request.url, request.headers);

  if (toVerify === null) return { valid: false, reason: 'missing_header' };

  const ok = createVerify('sha256').update(toVerify).verify(publicKey, params.signature, 'base64');

  return ok ? { valid: true } : { valid: false, reason: 'bad_signature' };
}

/** How app B answers. The default is 202 Accepted with no body, like an inbox. */
export type AppHandler = (request: ReceivedRequest, res: http.ServerResponse) => void;

/** A stub instance that records each request it gets, byte for byte. */
export interface StubApp {
  url: string;
  received: ReceivedRequest[];
  /** Replace how the app answers. */
  setHandler(handler: AppHandler): void;
  close(): Promise<void>;
}

/**
 * Start a stub ActivityPub instance on a localhost port. It keeps the raw body bytes.
 *
 * @complexity O(1) to start; O(n) per request where n is body length
 */
export async function startStubApp(): Promise<StubApp> {
  const received: ReceivedRequest[] = [];
  let handler: AppHandler = (_request, res) => {
    res.writeHead(202);
    res.end();
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const request = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks),
      };

      received.push(request);
      handler(request, res);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address() as { port: number };

  return {
    url: `http://127.0.0.1:${port}`,
    received,
    setHandler: (next) => {
      handler = next;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A response that app A got back. */
export interface RelayResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** Two nodes, A and B, with real gateways between app A and app B. */
export interface FederationRelay {
  nodeA: TestNode;
  nodeB: TestNode;
  /** The service name of app B on node B. */
  serviceName: string;
  /** Gateway B, the real peer app, for requests that skip gateway A. */
  gatewayB: FastifyInstance;
  appB: StubApp;
  /** What reached gateway B from gateway A: the output of the outbound hop. */
  atGatewayB: ReceivedRequest[];
  /** The node signatures that gateway A made, in order. */
  nodeSignatures: SignedHeaders[];
  /** Send a request from app A to gateway A, over plain HTTP from loopback, as a container does. */
  sendFromAppA(request: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: Buffer;
  }): Promise<RelayResponse>;
  close(): Promise<void>;
}

// Gateway A signs with node A's real keys. The rest of the identity service is not on
// this path, so a stub db is enough.
function identityServiceFor(node: TestNode, nodeSignatures: SignedHeaders[]): IdentityService {
  const stubDb = {
    async getIdentity() {
      return null;
    },
    async getCurrentCa() {
      return null;
    },
  } as unknown as IdentityDb;

  return {
    ...createIdentityService({ db: stubDb, encryptionSecret: JWT_SECRET }),
    async signRequest(method: string, path: string, body: string | Buffer | null) {
      const signed = await node.sign(method, path, body);

      nodeSignatures.push(signed);
      return signed;
    },
  };
}

/**
 * Start the real two-hop relay on localhost: app A → gateway A (outbound) → HTTPS, pinned
 * to node B's node CA → gateway B (inbound) → app B. Both gateways are the real peer app.
 * Used by the federation relay tests (the M4.1 go/no-go harness).
 *
 * @complexity O(1) plus key generation for two nodes (about 50 ms)
 */
export async function startFederationRelay(options: { serviceName?: string } = {}): Promise<FederationRelay> {
  const serviceName = options.serviceName ?? 'social';
  const nodeA = await createTestNode({ nickname: 'alice' });
  const nodeB = await createTestNode({ nickname: 'bob' });
  const nodeSignatures: SignedHeaders[] = [];
  const atGatewayB: ReceivedRequest[] = [];
  const appB = await startStubApp();

  const trustStoreB = createMockTrustStoreDb();
  await trustStoreB.addPeer({
    nickname: 'alice',
    publicKey: nodeA.publicKey,
    hashDomain: nodeA.hashDomain,
    endpoints: ['https://127.0.0.1:1'],
    mldsaPublicKey: nodeA.mldsaPublicKey,
    nodeCaCertPem: nodeA.nodeCa.ca.certPem,
    status: 'trusted',
  });

  const gatewayB = buildPeerApp({
    logger: false,
    identityService: identityServiceFor(nodeB, []),
    trustStoreDb: trustStoreB,
    trustedDevicesDb: createMockTrustedDevicesDb(),
    // App B is a federated app: its own name, and egress to friends, so friends reach it.
    inboundLimits: inboundCallLimits(),
    servicesDb: createMockServicesDb([
      {
        id: serviceName,
        name: serviceName,
        tier: 'managed',
        upstreamUrl: appB.url,
        exposure: 'host',
        egress: 'peers',
        app: 'gotosocial',
        partOf: null,
        publicHost: null,
        friendRefusedPaths: null,
        enabled: true,
        createdAt: new Date(),
      },
    ]),
    ownHashDomain: nodeB.hashDomain,
    serviceMap: { [serviceName]: appB.url },
    jwtSecret: JWT_SECRET,
    https: { cert: nodeB.nodeCa.leaf.certPem, key: nodeB.nodeCa.leaf.keyPem },
  });

  // Runs before Fastify's own listener, so it sees each request as gateway A sent it.
  gatewayB.server.prependListener('request', (req: http.IncomingMessage) => {
    atGatewayB.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.alloc(0) });
  });

  await gatewayB.listen({ port: 0, host: '127.0.0.1' });

  const gatewayBPort = (gatewayB.server.address() as { port: number }).port;

  const trustStoreA = createMockTrustStoreDb();
  await trustStoreA.addPeer({
    nickname: 'bob',
    publicKey: nodeB.publicKey,
    hashDomain: nodeB.hashDomain,
    endpoints: [`https://127.0.0.1:${gatewayBPort}`],
    mldsaPublicKey: nodeB.mldsaPublicKey,
    nodeCaCertPem: nodeB.nodeCa.ca.certPem,
    status: 'trusted',
  });

  const gatewayA = buildPeerApp({
    logger: false,
    identityService: identityServiceFor(nodeA, nodeSignatures),
    trustStoreDb: trustStoreA,
    trustedDevicesDb: createMockTrustedDevicesDb(),
    inboundLimits: inboundCallLimits(),
    servicesDb: createMockServicesDb(),
    ownHashDomain: nodeA.hashDomain,
    serviceMap: {},
    jwtSecret: JWT_SECRET,
  });

  await gatewayA.listen({ port: 0, host: '127.0.0.1' });

  const gatewayAPort = (gatewayA.server.address() as { port: number }).port;

  const sendFromAppA: FederationRelay['sendFromAppA'] = (request) =>
    new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: gatewayAPort,
        method: request.method,
        path: request.path,
        headers: request.headers,
      });

      req.on('response', (res) => {
        const chunks: Buffer[] = [];

        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        );
        res.on('error', reject);
      });

      req.on('error', reject);
      req.end(request.body);
    });

  return {
    nodeA,
    nodeB,
    serviceName,
    gatewayB,
    appB,
    atGatewayB,
    nodeSignatures,
    sendFromAppA,
    async close() {
      await gatewayA.close();
      await gatewayB.close();
      await appB.close();
    },
  };
}

/** Call limits that are wide, so a test sets only the limit it checks. */
export function limitsWith(options: Partial<CallLimitsOptions>): CallLimits {
  return createCallLimits({ callsPerMinute: 1000, friendCallsAtOnce: 1000, totalCallsAtOnce: 1000, ...options });
}
