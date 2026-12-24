import { test, expect, vi, beforeEach } from 'vitest';
import {
  broadcastContactCard,
  cardDigest,
  deliverCardOnce,
  nudgeCardDelivery,
  CARD_RETRY_DELAYS_MS,
} from './broadcast-card.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { createTestNode } from '../crypto/test-helpers.js';
import type { IdentityService } from './service.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import type { FastifyBaseLogger } from 'fastify';

vi.mock('../net/pinned-fetch.js', () => ({
  pinnedRequest: vi.fn(),
}));

const fakeLog = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  trace: vi.fn(),
  fatal: vi.fn(),
  child: () => fakeLog,
  level: 'info',
  silent: vi.fn(),
} as unknown as FastifyBaseLogger;

let mockTrust: ReturnType<typeof createMockTrustStoreDb>;

function makeIdentityService(): IdentityService {
  return {
    async ensureIdentity() {},
    async getIdentity() {
      return {
        nickname: 'me',
        publicKey: 'ed25519:meeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee=',
        nodeUrl: null,
        contactCard: {
          version: 4 as const,
          nickname: 'me',
          public_key: 'ed25519:meeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee=',
          mldsa_public_key: 'mldsa87:mock',
          hash_domain: '00000000',
          endpoints: ['https://mynode.example.com:8443'],
          node_ca: 'node CA',
        },
        nodeCode: 'm'.repeat(64),
        codeText: `IDK4:${'m'.repeat(64)};https://mynode.example.com:8443;me`,
      };
    },
    async getTlsCert() {
      return null;
    },
    async ensureCustomCa() {},
    async signFriendLeaf() {
      return null;
    },
    async ensureServingCert() {
      return false;
    },
    async getCustomCaCert() {
      return null;
    },
    async prepareNextCa() {
      throw new Error('not used');
    },
    async getNextCaInfo() {
      return null;
    },
    async getNextCaCert() {
      return null;
    },
    async cancelNextCa() {},
    async switchToNextCa() {
      throw new Error('not used');
    },
    async getCaOverlap() {
      return null;
    },
    async extendCaOverlap() {
      throw new Error('not used');
    },
    async endCaOverlap() {},
    async markCaOverlapReminded() {},
    async getCaInfo() {
      return null;
    },
    async getTrustMode() {
      return 'private' as const;
    },
    async setTrustMode() {},
    async getDuckdnsConfig() {
      return null;
    },
    async getDuckdnsStatus() {
      return null;
    },
    async setDuckdnsConfig() {},
    async clearDuckdnsConfig() {},
    async recordDuckdnsCheck() {},
    async recordDuckdnsAdminCheck() {},
    async getConnectivityState() {
      return null;
    },
    async recordConnectivityCheck() {},
    async getWebhookState() {
      return { url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null };
    },
    async setWebhookUrl() {},
    async clearWebhookConfig() {},
    async recordWebhookFire() {},
    async testWebhook() {
      return { ok: true };
    },
    async getLetsEncryptCert() {
      return null;
    },
    async getLetsEncryptStatus() {
      return {
        hasCert: false,
        names: [],
        notAfter: null,
        lastAttemptAt: null,
        lastError: null,
        wildcard: { names: [], notAfter: null, lastAttemptAt: null, lastError: null },
      };
    },
    async saveLetsEncryptCert() {},
    async getLetsEncryptWildcardCert() {
      return null;
    },
    async saveLetsEncryptWildcardCert() {},
    async recordLetsEncryptWildcardError() {},
    async getPublicAppDomain() {
      return null;
    },
    async getEasyModeConfig() {
      return null;
    },
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async updateNickname() {},
    async updateNodeUrl() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock-sig', 'X-IDK-PublicKey': 'ed25519:mock', 'X-IDK-Signature-PQ': 'mock-pq' };
    },
    async getSignedCard() {
      return { version: 4 as const, payload: '{}', sig_ed25519: 'e', sig_mldsa87: 'm' };
    },
    async getNodeTls() {
      return null;
    },
  };
}

beforeEach(() => {
  mockTrust = createMockTrustStoreDb();
  vi.mocked(pinnedRequest).mockReset();
});

test('broadcastContactCard sends to every trusted peer and reports counts', async () => {
  await mockTrust.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=',
    hashDomain: 'abcd1234',
    endpoints: ['https://alice.example.com:8443'],
    nodeCaCertPem: 'a node CA',
    status: 'trusted',
  });
  await mockTrust.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb=',
    hashDomain: 'efef5678',
    endpoints: ['https://bob.example.com:8443'],
    nodeCaCertPem: 'b node CA',
    status: 'trusted',
  });

  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 2, succeeded: 2, failed: 0 });
  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(2);

  // Each call should target the per-peer endpoint + the update path.
  const targetUrls = vi.mocked(pinnedRequest).mock.calls.map((c) => c[0].url.toString());
  expect(targetUrls).toEqual(
    expect.arrayContaining([
      expect.stringContaining('https://alice.example.com:8443/peer-rpc/contact-card-update'),
      expect.stringContaining('https://bob.example.com:8443/peer-rpc/contact-card-update'),
    ]),
  );

  // The body is the signed card, and each call pins the friend's node CA.
  const firstCall = vi.mocked(pinnedRequest).mock.calls[0][0];
  expect(JSON.parse(firstCall.body as string)).toEqual({
    signedCard: { version: 4, payload: '{}', sig_ed25519: 'e', sig_mldsa87: 'm' },
  });
  expect(firstCall.nodeCaPem).toMatch(/^[ab] node CA$/);
});

test('broadcastContactCard counts unreachable peers as failed without aborting', async () => {
  await mockTrust.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=',
    hashDomain: 'abcd1234',
    endpoints: ['https://alice.example.com:8443'],
    nodeCaCertPem: 'a node CA',
    status: 'trusted',
  });
  await mockTrust.addPeer({
    nickname: 'down',
    publicKey: 'ed25519:dddddddddddddddddddddddddddddddddddddddddddd=',
    hashDomain: 'beefbeef',
    endpoints: ['https://down.example.com:8443'],
    nodeCaCertPem: 'd node CA',
    status: 'trusted',
  });

  vi.mocked(pinnedRequest)
    .mockResolvedValueOnce({ status: 200, body: '{"ok":true}' })
    .mockRejectedValueOnce(new Error('Connection refused'));

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result.attempted).toBe(2);
  expect(result.succeeded).toBe(1);
  expect(result.failed).toBe(1);
});

test('broadcastContactCard skips non-trusted peers (invited, blocked, etc.)', async () => {
  await mockTrust.addPeer({
    nickname: 'pending',
    publicKey: 'ed25519:pendingpendingpendingpendingpendingpendingpe=',
    hashDomain: 'p1pendin',
    endpoints: ['https://pending.example.com:8443'],
    status: 'invited',
  });
  await mockTrust.addPeer({
    nickname: 'blocked',
    publicKey: 'ed25519:blockedblockedblockedblockedblockedblockedbl=',
    hashDomain: 'b1blocke',
    endpoints: ['https://blocked.example.com:8443'],
    status: 'blocked',
  });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

test('broadcastContactCard counts a peer with no endpoint as failed', async () => {
  await mockTrust.addPeer({
    nickname: 'incomplete',
    publicKey: 'ed25519:incompleteincompleteincompleteincompleteinco=',
    hashDomain: '11111111',
    endpoints: [],
    status: 'trusted',
  });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
});

test('broadcastContactCard returns zero counts when no identity exists', async () => {
  const service: IdentityService = {
    ...makeIdentityService(),
    async getIdentity() {
      return null;
    },
  };

  await mockTrust.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=',
    hashDomain: 'abcd1234',
    endpoints: ['https://alice.example.com:8443'],
    status: 'trusted',
  });

  const result = await broadcastContactCard(service, mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

// --- Card delivery: retries until each friend confirms the current card ---

const MINUTE = 60_000;
const T0 = new Date('2026-12-13T12:00:00Z');

async function addFriend(nickname = 'alice') {
  return mockTrust.addPeer({
    nickname,
    publicKey: `ed25519:${nickname.padEnd(43, 'x')}=`,
    // Alice keeps the name the tests check; each other friend gets its own.
    hashDomain: nickname === 'alice' ? '12345678' : nickname.padEnd(8, '0').slice(0, 8),
    endpoints: [`https://${nickname}.example.com:8443`],
    status: 'trusted',
  });
}

function deps(identityService = makeIdentityService()) {
  return { identityService, trustStoreDb: mockTrust, log: fakeLog };
}

async function currentDigest() {
  const identity = await makeIdentityService().getIdentity();
  return cardDigest(identity!.contactCard);
}

test('cardDigest changes when any field of the card changes', async () => {
  const identity = await makeIdentityService().getIdentity();
  const card = identity!.contactCard;

  expect(cardDigest(card)).toBe(cardDigest({ ...card }));
  expect(cardDigest({ ...card, endpoints: ['https://new.example.com:8443'] })).not.toBe(cardDigest(card));
  expect(cardDigest({ ...card, node_ca: 'new CA' })).not.toBe(cardDigest(card));
});

test('a confirmed card is recorded, and the next pass sends nothing', async () => {
  const friend = await addFriend();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  const first = await deliverCardOnce(deps(), { now: T0 });

  expect(first).toEqual({ attempted: 1, succeeded: 1, failed: 0 });
  expect(friend.cardConfirmedDigest).toBe(await currentDigest());

  const second = await deliverCardOnce(deps(), { now: T0 });

  expect(second).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(1);
});

test('a failed send waits for the next delay, then tries again', async () => {
  const friend = await addFriend();
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('Connection refused'));

  await deliverCardOnce(deps(), { now: T0 });

  expect(friend.cardFailedAttempts).toBe(1);
  expect(friend.cardNextAttemptAt).toEqual(new Date(T0.getTime() + MINUTE));
  expect(friend.cardLastError).toContain('Connection refused');

  const early = await deliverCardOnce(deps(), { now: new Date(T0.getTime() + MINUTE - 1) });

  expect(early.attempted).toBe(0);

  const due = await deliverCardOnce(deps(), { now: new Date(T0.getTime() + MINUTE) });

  expect(due.attempted).toBe(1);
  expect(friend.cardFailedAttempts).toBe(2);
});

test('the delays climb to once a day and stay there', async () => {
  const friend = await addFriend();
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('down'));

  expect(CARD_RETRY_DELAYS_MS).toEqual([MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 240 * MINUTE, 1440 * MINUTE]);

  let now = T0;
  const delays: number[] = [];

  for (let i = 0; i < 8; i++) {
    await deliverCardOnce(deps(), { now });
    delays.push(friend.cardNextAttemptAt!.getTime() - now.getTime());
    now = friend.cardNextAttemptAt!;
  }

  expect(delays).toEqual([...CARD_RETRY_DELAYS_MS, 1440 * MINUTE, 1440 * MINUTE]);
});

test('a send that works after failures clears the count, the next try, and the error', async () => {
  const friend = await addFriend();
  vi.mocked(pinnedRequest).mockRejectedValueOnce(new Error('down'));
  await deliverCardOnce(deps(), { now: T0 });

  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });
  await deliverCardOnce(deps(), { now: new Date(T0.getTime() + MINUTE) });

  expect(friend.cardFailedAttempts).toBe(0);
  expect(friend.cardNextAttemptAt).toBeNull();
  expect(friend.cardLastError).toBeNull();
  expect(friend.cardConfirmedDigest).toBe(await currentDigest());
});

test('a reply that is not 2xx counts as a failure, with the status in the error', async () => {
  const friend = await addFriend();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 403, body: '{"error":"Peer not trusted"}' });

  const result = await deliverCardOnce(deps(), { now: T0 });

  expect(result.failed).toBe(1);
  expect(friend.cardLastError).toContain('403');
  expect(friend.cardConfirmedDigest).toBeNull();
});

test('a changed card makes a friend who had the old card behind again', async () => {
  const friend = await addFriend();
  friend.cardConfirmedDigest = 'digest-of-an-older-card';
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  const result = await deliverCardOnce(deps(), { now: T0 });

  expect(result.attempted).toBe(1);
  expect(friend.cardConfirmedDigest).toBe(await currentDigest());
});

test('broadcastContactCard sends at once to a friend who is waiting for a retry', async () => {
  const friend = await addFriend();
  friend.cardFailedAttempts = 3;
  friend.cardNextAttemptAt = new Date(Date.now() + 60 * MINUTE);
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result.attempted).toBe(1);
  expect(friend.cardFailedAttempts).toBe(0);
});

test('Send now sends to one friend even before the next try is due', async () => {
  const friend = await addFriend('alice');
  const other = await addFriend('bob');
  friend.cardFailedAttempts = 2;
  friend.cardNextAttemptAt = new Date(T0.getTime() + 60 * MINUTE);
  other.cardFailedAttempts = 2;
  other.cardNextAttemptAt = new Date(T0.getTime() + 60 * MINUTE);
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  const result = await deliverCardOnce(deps(), { now: T0, onlyPeerId: friend.id });

  expect(result).toEqual({ attempted: 1, succeeded: 1, failed: 0 });
  expect(other.cardFailedAttempts).toBe(2);
});

test('each send is signed on its own, so a retry has a fresh signature', async () => {
  await addFriend('alice');
  await addFriend('bob');
  const identityService = makeIdentityService();
  const signRequest = vi.spyOn(identityService, 'signRequest');
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  await deliverCardOnce(deps(identityService), { now: T0 });

  expect(signRequest).toHaveBeenCalledTimes(2);
});

test('two passes at the same time send to a friend only once', async () => {
  await addFriend();
  let release!: () => void;
  vi.mocked(pinnedRequest).mockImplementation(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ status: 200, body: '{"ok":true}' });
      }),
  );

  const first = deliverCardOnce(deps(), { now: T0 });
  const second = deliverCardOnce(deps(), { now: T0 });
  await vi.waitFor(() => expect(release).toBeDefined());
  release();
  await Promise.all([first, second]);

  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(1);
});

test('nudgeCardDelivery makes a behind friend in backoff due now, and leaves others alone', async () => {
  const behind = await addFriend('alice');
  behind.cardFailedAttempts = 4;
  behind.cardNextAttemptAt = new Date(T0.getTime() + 240 * MINUTE);
  const current = await addFriend('bob');
  current.cardConfirmedDigest = await currentDigest();

  await nudgeCardDelivery(mockTrust, behind);
  await nudgeCardDelivery(mockTrust, current);

  expect(behind.cardNextAttemptAt).toBeNull();
  expect(current.cardNextAttemptAt).toBeNull();
  expect(current.cardFailedAttempts).toBe(0);
});

test("each send asks for the friend's <hash>.idknet name", async () => {
  await addFriend('alice');
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  await deliverCardOnce(deps(), { now: T0 });

  expect(vi.mocked(pinnedRequest).mock.calls[0][0].hashDomain).toBe('12345678');
});

// --- A friend whose invite got no answer gets the invite again ---

async function addUnansweredFriend() {
  return mockTrust.addPeer({
    nickname: 'carol',
    publicKey: 'ed25519:cccccccccccccccccccccccccccccccccccccccccccc=',
    hashDomain: 'cccc1234',
    endpoints: ['https://carol.example.com:8443'],
    nodeCaCertPem: 'c node CA',
    status: 'invite_failed',
  });
}

test('an invite with no answer is sent again to the invite path', async () => {
  await addUnansweredFriend();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 202, body: '{"ok":true,"mutual":false}' });

  await deliverCardOnce({ identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog });

  const call = vi.mocked(pinnedRequest).mock.calls[0][0];
  expect(call.url.toString()).toBe('https://carol.example.com:8443/peer-rpc/invite');
  expect(call).toMatchObject({ nodeCaPem: 'c node CA', hashDomain: 'cccc1234' });
});

test('"not yet" makes the friend invited, and the loop stops trying', async () => {
  const peer = await addUnansweredFriend();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 202, body: '{"ok":true,"mutual":false}' });
  const deps = { identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog };

  await deliverCardOnce(deps);
  expect((await mockTrust.getPeerById(peer.id))?.status).toBe('invited');

  vi.mocked(pinnedRequest).mockClear();
  await deliverCardOnce(deps);
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

test('"mutual" makes the friend trusted, and the card follows at once', async () => {
  const peer = await addUnansweredFriend();
  vi.mocked(pinnedRequest)
    .mockResolvedValueOnce({ status: 200, body: '{"ok":true,"mutual":true}' })
    .mockResolvedValue({ status: 200, body: '{"ok":true}' });

  await deliverCardOnce({ identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog });
  await vi.waitFor(() => expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(2));

  expect(vi.mocked(pinnedRequest).mock.calls[1][0].url.toString()).toContain('/peer-rpc/contact-card-update');
  await vi.waitFor(async () => expect((await mockTrust.getPeerById(peer.id))?.cardConfirmedDigest).not.toBeNull());
  expect((await mockTrust.getPeerById(peer.id))?.status).toBe('trusted');
});

test('an invite with no answer waits for the next delay, with the error kept', async () => {
  const peer = await addUnansweredFriend();
  const now = new Date('2026-12-16T00:00:00Z');
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('connect ECONNREFUSED'));
  const deps = { identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog };

  await deliverCardOnce(deps, { now });

  const after = await mockTrust.getPeerById(peer.id);
  expect(after).toMatchObject({
    status: 'invite_failed',
    cardFailedAttempts: 1,
    cardLastError: 'connect ECONNREFUSED',
  });
  expect(after?.cardNextAttemptAt?.getTime()).toBe(now.getTime() + CARD_RETRY_DELAYS_MS[0]);

  vi.mocked(pinnedRequest).mockClear();
  await deliverCardOnce(deps, { now: new Date(now.getTime() + CARD_RETRY_DELAYS_MS[0] - 1) });
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

test('a new status clears the retry schedule, so card updates start with fresh delays', async () => {
  const peer = await addUnansweredFriend();
  await mockTrust.updatePeer(peer.id, {
    cardFailedAttempts: 5,
    cardNextAttemptAt: new Date('2027-01-01T00:00:00Z'),
    cardLastError: 'old',
  });

  const after = await mockTrust.updatePeer(peer.id, { status: 'trusted' });

  expect(after).toMatchObject({ cardFailedAttempts: 0, cardNextAttemptAt: null, cardLastError: null });
});

// --- A friend scanned while their node was offline: fetch the card, then invite ---

async function addPendingFriend() {
  const node = await createTestNode({ nickname: 'dave', endpoints: ['https://dave.example.com:8443'] });
  const peer = await mockTrust.addPeer({
    nickname: 'dave',
    publicKey: null,
    hashDomain: null,
    endpoints: ['https://dave.example.com:8443'],
    nodeCode: node.nodeCode,
    status: 'card_pending',
  });

  return { node, peer };
}

test('a card_pending friend gets a card fetch, then the invite, and their keys are saved', async () => {
  const { node, peer } = await addPendingFriend();
  vi.mocked(pinnedRequest).mockImplementation(async (options) =>
    options.method === 'GET'
      ? { status: 200, body: JSON.stringify(await node.signedCard()) }
      : { status: 202, body: '{"ok":true,"mutual":false}' },
  );

  await deliverCardOnce({ identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog });

  const calls = vi.mocked(pinnedRequest).mock.calls.map((c) => c[0].url.toString());
  expect(calls).toEqual([
    `https://dave.example.com:8443/peer-rpc/card/${node.nodeCode}`,
    'https://dave.example.com:8443/peer-rpc/invite',
  ]);
  expect(await mockTrust.getPeerById(peer.id)).toMatchObject({
    status: 'invited',
    publicKey: node.publicKey,
    hashDomain: node.hashDomain,
    nodeCaCertPem: node.card.node_ca,
  });
});

test('a card_pending friend whose node is still offline waits for the next delay', async () => {
  const { peer } = await addPendingFriend();
  const now = new Date('2026-12-16T00:00:00Z');
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('connect ETIMEDOUT'));

  await deliverCardOnce({ identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog }, { now });

  const after = await mockTrust.getPeerById(peer.id);
  expect(after).toMatchObject({ status: 'card_pending', cardFailedAttempts: 1 });
  expect(after?.cardLastError).toContain('ETIMEDOUT');
  expect(after?.cardNextAttemptAt?.getTime()).toBe(now.getTime() + CARD_RETRY_DELAYS_MS[0]);
});

test('a friend whose invite made them trusted during the card fetch stays trusted', async () => {
  const { node, peer } = await addPendingFriend();
  vi.mocked(pinnedRequest).mockImplementation(async () => {
    // The friend's own invite lands while our fetch is on the way.
    await mockTrust.updatePeer(peer.id, { status: 'trusted', publicKey: node.publicKey, hashDomain: node.hashDomain });
    return { status: 200, body: JSON.stringify(await node.signedCard()) };
  });

  await deliverCardOnce({ identityService: makeIdentityService(), trustStoreDb: mockTrust, log: fakeLog });

  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(1);
  expect((await mockTrust.getPeerById(peer.id))?.status).toBe('trusted');
});
