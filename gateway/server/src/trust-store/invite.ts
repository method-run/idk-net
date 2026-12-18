import type { FastifyBaseLogger } from 'fastify';
import { endpointError, openSignedCard, primaryEndpoint, type ContactCard } from '../crypto/contact-card.js';
import { parseCodeText } from '../crypto/node-code.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import { FriendNameTakenError, type PeerStatus, type TrustStoreDb, type TrustStorePeer } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { deliverCardOnce, sendCardSoon } from '../identity/broadcast-card.js';

// Adding a friend from their code: fetch their card, check it against the node code, and
// send them an invite. The Peers page and the road screen both add a friend, so both
// routes call inviteFriend here, and the two can not drift.

const INVITE_PATH = '/peer-rpc/invite';
/** The door route that gives a node's signed card to whoever knows its node code. */
export const CARD_PATH = '/peer-rpc/card';

/** The refusal when you try to invite your own node, for example by scanning your own code. */
export const OWN_CARD_ERROR = "That is your own node's code";
/** The refusal when the scan or the paste holds no `IDK4:` code. */
export const NOT_A_CODE_ERROR = 'That is not an idk-net code. It must contain "IDK4:".';

type InviteStatus = Extract<PeerStatus, 'invited' | 'trusted' | 'invite_failed'>;

interface SignedPeerRpcOptions {
  identityService: IdentityService;
  endpoint: string;
  path: string;
  /** Already-stringified JSON body, exactly as it will be signed and sent. */
  body: string;
  /** The friend's node CA (PEM). The call trusts only it. */
  nodeCaPem: string;
  /** The friend's hash domain: the call asks for `node.<hash>.idknet` by name. */
  hashDomain: string;
  log: FastifyBaseLogger;
  timeoutMs?: number;
}

/**
 * Sign a peer-RPC request with both node keys and send it, pinned to the friend's node CA.
 * Returns the response status and raw body. Used by sendInvite.
 *
 * @complexity O(1) plus network round-trip and response body size
 */
export async function sendSignedPeerRpc(options: SignedPeerRpcOptions): Promise<{ status: number; body: string }> {
  const { identityService, endpoint, path, body, nodeCaPem, hashDomain, log, timeoutMs } = options;
  const headers = await identityService.signRequest('POST', path, body);
  const url = new URL(`${endpoint}${path}`);

  try {
    return await pinnedRequest({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      nodeCaPem,
      hashDomain,
      timeoutMs,
    });
  } catch (err) {
    log.warn({ endpoint, path, err }, 'signed peer-RPC failed');
    throw err;
  }
}

/** Where to send an invite: what the node knows about the friend from their checked card. */
export interface InviteTarget {
  endpoint: string | undefined;
  nodeCaPem: string | null;
  hashDomain: string | null;
}

/** The friend's answer to an invite, and a short error for the UI when there was none. */
export interface InviteResult {
  status: InviteStatus;
  error: string | null;
}

// Errors are shown in the UI; keep them short.
const MAX_ERROR_LENGTH = 200;

/**
 * Send this node's signed card to a friend's door as an invite.
 * The status is 'trusted' when the friend's node already holds our node code (the "mutual"
 * answer), 'invited' when it answers "not yet", or 'invite_failed' when it can not be
 * reached. Used by inviteFriend and by the card delivery loop, which retries a failed invite.
 *
 * @complexity O(1) plus network round-trip
 */
export async function sendInvite(
  identityService: IdentityService,
  target: InviteTarget,
  log: FastifyBaseLogger,
  /** Defaults to pinnedRequest's own timeout. */
  timeoutMs?: number,
): Promise<InviteResult> {
  const failed = (error: string): InviteResult => ({
    status: 'invite_failed',
    error: error.slice(0, MAX_ERROR_LENGTH),
  });

  if (!target.endpoint) return failed('Friend has no address');
  if (!target.nodeCaPem || !target.hashDomain) return failed('Friend has no card');

  let result: { status: number; body: string };

  try {
    result = await sendSignedPeerRpc({
      identityService,
      endpoint: target.endpoint,
      path: INVITE_PATH,
      body: JSON.stringify({ signedCard: await identityService.getSignedCard() }),
      nodeCaPem: target.nodeCaPem,
      hashDomain: target.hashDomain,
      log,
      timeoutMs,
    });
  } catch (err) {
    // Already logged by sendSignedPeerRpc
    return failed(err instanceof Error ? err.message : String(err));
  }

  if (result.status < 200 || result.status >= 300) {
    log.warn({ endpoint: target.endpoint, status: result.status }, 'invite returned non-2xx');
    return failed(`Friend answered ${result.status}`);
  }

  let resBody: { ok: boolean; mutual?: boolean };

  try {
    resBody = JSON.parse(result.body) as { ok: boolean; mutual?: boolean };
  } catch {
    log.warn(
      { endpoint: target.endpoint, bodyPreview: result.body.slice(0, 200) },
      'invite response is not valid JSON',
    );
    return failed('Friend sent an answer that is not JSON');
  }

  return { status: resBody.mutual ? 'trusted' : 'invited', error: null };
}

/** A friend's card, fetched from their door and checked against their node code. */
export type FetchCardResult = { ok: true; card: ContactCard; issuedAt: Date } | { ok: false; error: string };

/**
 * Fetch a friend's signed card from their door, and check it against the node code that
 * the owner scanned or pasted. The fetch needs no certificate check: the node code is the
 * trust anchor. Used by inviteFriend.
 *
 * @complexity O(n) in the card size, plus one network round trip
 */
export async function fetchFriendCard(
  address: string,
  nodeCode: string,
  /** Defaults to pinnedRequest's own timeout. */
  timeoutMs?: number,
): Promise<FetchCardResult> {
  let url: URL;

  try {
    url = new URL(`${CARD_PATH}/${nodeCode}`, address);
  } catch {
    return { ok: false, error: 'The address in the code is not valid' };
  }

  let response: { status: number; body: string };

  try {
    response = await pinnedRequest({ url, method: 'GET', headers: {}, unverified: true, timeoutMs });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Could not reach your friend's node: ${reason}` };
  }

  if (response.status === 404) {
    return { ok: false, error: "Your friend's node does not have that code. Check the code and the address." };
  }

  if (response.status !== 200) return { ok: false, error: `Your friend's node answered ${response.status}` };

  let signed: unknown;

  try {
    signed = JSON.parse(response.body);
  } catch {
    return { ok: false, error: "Your friend's node did not send a card" };
  }

  const opened = await openSignedCard(signed, nodeCode);

  if (!opened.ok) return { ok: false, error: `The card does not match the code: ${opened.error}` };

  return { ok: true, card: opened.card, issuedAt: opened.issuedAt };
}

export interface InviteFriendDeps {
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  log: FastifyBaseLogger;
}

/** The HTTP reply for an invite: the saved friend, or why the code was refused. */
export type InviteFriendResult =
  { statusCode: 201; body: TrustStorePeer } | { statusCode: 400 | 409; body: { error: string; details?: string[] } };

const ALREADY_ADDED = 'You already added this friend';

/**
 * The message to show when a new friend's node name (`<hash>.idknet`) is already your
 * node's or another friend's, or null when it is free. The hash is only 8 hex characters,
 * so a node can make a key with a chosen hash, and then answer for another friend's
 * apps. Two friends with one name can not be told apart, so the second one is refused.
 * Used wherever a friend's card is saved for the first time.
 *
 * @complexity O(1) plus two lookups
 */
export async function hashDomainClash(
  deps: { trustStoreDb: TrustStoreDb; identityService?: IdentityService },
  hashDomain: string,
  /** The friend's own row, which may already hold this name. */
  peerId?: string,
): Promise<string | null> {
  const own = await deps.identityService?.getIdentity();

  if (own && own.contactCard.hash_domain === hashDomain) return _nameTaken(hashDomain, 'your own node');

  const holder = await deps.trustStoreDb.getPeerByHashDomain(hashDomain);

  if (holder && holder.id !== peerId) return _nameTaken(hashDomain, `${holder.nickname}'s node`);

  return null;
}

// What the owner reads when a friend's node name is taken. Only the owner sees it: it
// names a friend, so the friend's node gets NAME_TAKEN_ERROR instead.
function _nameTaken(hashDomain: string, holder: string): string {
  return `Your friend's node name, ${hashDomain}.idknet, is already the name of ${holder}. idk-net can not tell two nodes with one name apart, so it does not add this friend.`;
}

/** What a friend's node reads when its name is taken here. It names no one. */
export const NAME_TAKEN_ERROR = 'This node name is already taken here, so this node can not be added.';

/**
 * Run one save of a friend's card, and give `{ saved }`, or null when the node name was taken at the
 * same moment (the unique index refused it). The callers check the name first; this
 * covers two saves that pass the check together.
 *
 * @complexity O(1) plus the save
 */
export async function saveUnlessNameTaken<T>(save: () => Promise<T>): Promise<{ saved: T } | null> {
  try {
    return { saved: await save() };
  } catch (err) {
    if (err instanceof FriendNameTakenError) return null;
    throw err;
  }
}

/**
 * Add a friend from their code text: fetch their card, check it against the node code,
 * save them, and send them an invite. The friend ends as trusted (they already scanned
 * you), invited (they have not yet), invite_failed (their door did not answer the invite),
 * or card_pending (their node did not give its card). The card delivery loop retries the
 * last two. Scanning the code of a card_pending friend again takes its new address and
 * tries at once. Used by POST /peers on the dashboard and by the road screen's
 * POST /device-rpc/peer-invite.
 *
 * @complexity O(1) plus two network round trips
 */
export async function inviteFriend(
  deps: InviteFriendDeps,
  codeText: unknown,
  note?: string,
): Promise<InviteFriendResult> {
  const code = typeof codeText === 'string' ? parseCodeText(codeText) : null;

  if (!code) return { statusCode: 400, body: { error: NOT_A_CODE_ERROR } };

  const own = await deps.identityService.getIdentity();

  // Your own door would answer with your own card, and the save would collide with it.
  if (own && own.nodeCode === code.nodeCode) return { statusCode: 400, body: { error: OWN_CARD_ERROR } };

  // The node calls this address before it has a card, so it gets the card's address rules.
  const addressError = endpointError(code.address);

  if (addressError)
    return { statusCode: 400, body: { error: `The address in the code can not be used: ${addressError}` } };

  const known = await deps.trustStoreDb.getPeerByNodeCode(code.nodeCode);

  if (known && known.status !== 'card_pending') return { statusCode: 409, body: { error: ALREADY_ADDED } };

  const fetched = await fetchFriendCard(code.address, code.nodeCode);

  if (!fetched.ok) {
    // Keep the code, so the card delivery loop fetches the card when their node is back.
    const fields = { nickname: code.nickname, endpoints: [code.address] };
    const pending = known
      ? await deps.trustStoreDb.updatePeer(known.id, fields)
      : await deps.trustStoreDb.addPeer({
          ...fields,
          publicKey: null,
          hashDomain: null,
          nodeCode: code.nodeCode,
          status: 'card_pending',
          notes: note ?? null,
        });

    const saved = await deps.trustStoreDb.updatePeer(pending!.id, { cardLastError: fetched.error });

    return { statusCode: 201, body: saved ?? pending! };
  }

  const { card, issuedAt } = fetched;
  const holder = await deps.trustStoreDb.getPeerByPublicKey(card.public_key);

  if (holder && holder.id !== known?.id) return { statusCode: 409, body: { error: ALREADY_ADDED } };

  const clash = await hashDomainClash(deps, card.hash_domain, known?.id);

  if (clash) return { statusCode: 409, body: { error: clash } };

  // Save first: the friend's invite may arrive while ours is on the way, and it must find us.
  const fields = savedCardFields(card, issuedAt);
  const result = await saveUnlessNameTaken(async () =>
    known
      ? (await deps.trustStoreDb.updatePeer(known.id, { ...fields, status: 'invited' }))!
      : await deps.trustStoreDb.addPeer({ ...fields, nodeCode: code.nodeCode, status: 'invited', notes: note ?? null }),
  );

  if (!result) return { statusCode: 409, body: { error: NAME_TAKEN_ERROR } };

  const peer = result.saved;

  const { status, peer: current } = await inviteSavedFriend(deps, peer);

  // The friendship is mutual now: send our card at once, not at the next minute pass.
  if (status === 'trusted') sendCardSoon(deps, peer.id);

  return { statusCode: 201, body: current };
}

/**
 * Finish adding a card_pending friend once the card delivery loop has fetched their card:
 * store the card, then invite. Refuses a card whose key another friend already holds.
 * The caller sends the card when the friend ends trusted.
 *
 * @complexity O(1) plus one network round trip
 */
export async function completePendingFriend(
  deps: InviteFriendDeps,
  peer: TrustStorePeer,
  card: ContactCard,
  issuedAt: Date,
  /** Defaults to pinnedRequest's own timeout. */
  timeoutMs?: number,
): Promise<{ ok: true; status: InviteStatus } | { ok: false; error: string }> {
  const holder = await deps.trustStoreDb.getPeerByPublicKey(card.public_key);

  if (holder && holder.id !== peer.id) return { ok: false, error: `${holder.nickname} already has this key` };

  const clash = await hashDomainClash(deps, card.hash_domain, peer.id);

  if (clash) return { ok: false, error: clash };

  const result = await saveUnlessNameTaken(() =>
    deps.trustStoreDb.updatePeer(peer.id, { ...savedCardFields(card, issuedAt), status: 'invited' }),
  );

  if (!result) return { ok: false, error: NAME_TAKEN_ERROR };

  const { status } = await inviteSavedFriend(deps, result.saved ?? peer, timeoutMs);

  return { ok: true, status };
}

// Every field of a checked card that the trust store keeps.
function savedCardFields(card: ContactCard, issuedAt: Date) {
  return {
    nickname: card.nickname,
    publicKey: card.public_key,
    hashDomain: card.hash_domain,
    endpoints: card.endpoints,
    mldsaPublicKey: card.mldsa_public_key,
    nodeCaCertPem: card.node_ca,
    cardIssuedAt: issuedAt,
  };
}

// Send the invite to a friend whose card is saved, and store the answer. The friend's own
// invite may make them trusted while ours is on the way; then they stay trusted.
async function inviteSavedFriend(
  deps: InviteFriendDeps,
  peer: TrustStorePeer,
  timeoutMs?: number,
): Promise<{ status: InviteStatus; peer: TrustStorePeer }> {
  const { status } = await sendInvite(
    deps.identityService,
    { endpoint: primaryEndpoint(peer), nodeCaPem: peer.nodeCaCertPem, hashDomain: peer.hashDomain },
    deps.log,
    timeoutMs,
  );
  const current = (await deps.trustStoreDb.getPeerById(peer.id)) ?? peer;

  if (current.status === 'trusted') return { status: 'trusted', peer: current };
  if (status === 'invited') return { status, peer: current };

  return { status, peer: (await deps.trustStoreDb.updatePeer(peer.id, { status })) ?? current };
}

/** The HTTP reply for a retry: the friend's new status, or why it did not work. */
export type RetryFriendResult =
  | { statusCode: 200; body: { ok: true; status: PeerStatus } }
  | { statusCode: 400 | 404; body: { error: string } }
  | { statusCode: 502; body: { error: string; cardLastError: string | null; cardNextAttemptAt: Date | null } };

/**
 * Send a waiting invite again now: to an invite_failed friend, or fetch the card of a
 * card_pending one. It is the same send as the background retry, so a failure keeps its
 * place in the schedule. Used by POST /peers/:id/retry and POST /device-rpc/peers/:id/retry.
 *
 * @complexity O(1) plus up to two network round trips
 */
export async function retryFriend(deps: InviteFriendDeps, id: string): Promise<RetryFriendResult> {
  const peer = await deps.trustStoreDb.getPeerById(id);

  if (!peer) return { statusCode: 404, body: { error: 'Peer not found' } };

  // After "not yet", a retry only gets "not yet" again: the friend's own invite ends the wait.
  if (peer.status !== 'invite_failed' && peer.status !== 'card_pending') {
    return { statusCode: 400, body: { error: `Cannot retry peer with status '${peer.status}'` } };
  }

  await deliverCardOnce(deps, { onlyPeerId: id });

  const updated = await deps.trustStoreDb.getPeerById(id);

  if (!updated || updated.status === 'invite_failed' || updated.status === 'card_pending') {
    return {
      statusCode: 502,
      body: {
        error: 'Invite delivery failed',
        cardLastError: updated?.cardLastError ?? null,
        cardNextAttemptAt: updated?.cardNextAttemptAt ?? null,
      },
    };
  }

  return { statusCode: 200, body: { ok: true, status: updated.status } };
}
