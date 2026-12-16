import type { FastifyBaseLogger } from 'fastify';
import { endpointError, openSignedCard, primaryEndpoint, type ContactCard } from '../crypto/contact-card.js';
import { parseCodeText } from '../crypto/node-code.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import type { PeerStatus, TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { sendCardSoon } from '../identity/broadcast-card.js';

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
  hashDomain: string;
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
  if (!target.nodeCaPem) return failed('Friend has no node CA');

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
export async function fetchFriendCard(address: string, nodeCode: string): Promise<FetchCardResult> {
  let url: URL;

  try {
    url = new URL(`${CARD_PATH}/${nodeCode}`, address);
  } catch {
    return { ok: false, error: 'The address in the code is not valid' };
  }

  let response: { status: number; body: string };

  try {
    response = await pinnedRequest({ url, method: 'GET', headers: {}, unverified: true });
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
  | { statusCode: 201; body: TrustStorePeer }
  | { statusCode: 400 | 409 | 502; body: { error: string; details?: string[] } };

/**
 * Add a friend from their code text: fetch their card, check it against the node code,
 * save them, and send them an invite. The friend ends as trusted (they already scanned
 * you), invited (they have not yet), or invite_failed (their door did not answer the
 * invite; the card delivery loop retries it). Used by POST /peers on the dashboard and by
 * the road screen's POST /device-rpc/peer-invite.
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

  if (await deps.trustStoreDb.getPeerByNodeCode(code.nodeCode)) {
    return { statusCode: 409, body: { error: 'You already added this friend' } };
  }

  const fetched = await fetchFriendCard(code.address, code.nodeCode);

  if (!fetched.ok) return { statusCode: 502, body: { error: fetched.error } };

  const { card, issuedAt } = fetched;

  if (await deps.trustStoreDb.getPeerByPublicKey(card.public_key)) {
    return { statusCode: 409, body: { error: 'You already added this friend' } };
  }

  // Save first: the friend's invite may arrive while ours is on the way, and it must find us.
  const peer = await deps.trustStoreDb.addPeer({
    nickname: card.nickname,
    publicKey: card.public_key,
    hashDomain: card.hash_domain,
    endpoints: card.endpoints,
    tlsCaCertPem: card.tls_ca,
    nodeCode: code.nodeCode,
    mldsaPublicKey: card.mldsa_public_key,
    nodeCaCertPem: card.node_ca,
    cardIssuedAt: issuedAt,
    status: 'invited',
    notes: note ?? null,
  });

  const { status } = await sendInvite(
    deps.identityService,
    { endpoint: primaryEndpoint(card), nodeCaPem: card.node_ca, hashDomain: card.hash_domain },
    deps.log,
  );

  // The friend's own invite may have made them trusted while ours was on the way.
  const current = await deps.trustStoreDb.getPeerById(peer.id);

  if (current?.status === 'trusted' || status === 'invited') return { statusCode: 201, body: current ?? peer };

  const updated = await deps.trustStoreDb.updatePeer(peer.id, { status });

  // The friendship is mutual now: send our card at once, not at the next minute pass.
  if (status === 'trusted') sendCardSoon(deps, peer.id);

  return { statusCode: 201, body: updated ?? peer };
}
