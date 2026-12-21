import { useState, useEffect } from 'react';
import { useTitle } from '../hooks/useTitle.ts';
import { rowLabel } from '../lib/row-label.ts';
import { AddFriend, readAddFriendReply } from './AddFriend.tsx';
import { PageLoading } from './PageLoading.tsx';

interface Peer {
  id: string;
  nickname: string;
  publicKey: string;
  status: 'trusted' | 'blocked' | 'invited' | 'invite_failed' | 'card_pending';
  endpoints: string[];
  notes: string | null;
  addedAt: string;
  // Whether this friend confirmed your current contact card, and when your node tries again.
  cardUpToDate?: boolean;
  cardNextAttemptAt?: string | null;
  cardLastError?: string | null;
}

// The time of the node's next try, for example "14:05", or null when it tries soon.
function nextTryTime(peer: Peer): string | null {
  return peer.cardNextAttemptAt
    ? new Date(peer.cardNextAttemptAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
}

/** Say whether a friend has your latest card, and when your node tries again if not. */
function CardStatus({ peer }: { peer: Peer }) {
  if (peer.cardUpToDate) {
    return <small>Has your latest card</small>;
  }

  const nextTry = nextTryTime(peer);

  return (
    <small>
      {nextTry ? `Not yet. Next try at ${nextTry}.` : 'Not yet. Sending soon.'}
      {peer.cardLastError && ` Last error: ${peer.cardLastError}`}
    </small>
  );
}

/** Say that your node keeps sending the invite to a friend whose node did not answer. */
function InviteRetryStatus({ peer }: { peer: Peer }) {
  const nextTry = nextTryTime(peer);

  return (
    <small>
      Waiting for {peer.nickname}'s node. {nextTry ? `Next try at ${nextTry}.` : 'Trying soon.'}
      {peer.cardLastError && ` Last error: ${peer.cardLastError}`}
    </small>
  );
}

/**
 * The ids that name the buttons in a friend's row, so a screen reader says "Remove Bao".
 *
 * @complexity O(1)
 */
function friendRow(peer: Peer) {
  return rowLabel('friend', peer.id);
}

export function Peers() {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // Your own code text, so the add box can catch your own code and show yours after an add.
  const [ownCodeText, setOwnCodeText] = useState<string | null>(null);

  useTitle('Friends');

  async function fetchPeers() {
    try {
      const res = await fetch('/peers');

      if (res.ok) {
        setPeers(await res.json());
        setError('');
      } else {
        setError('Could not load your friends.');
      }
    } catch {
      setError('Could not load your friends.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchPeers();
    fetch('/identity')
      .then((r) => r.json())
      .then((data: { codeText?: string }) => setOwnCodeText(data.codeText ?? null))
      .catch(() => {});
  }, []);

  async function addFriend(code: string) {
    try {
      const res = await fetch('/peers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      return await readAddFriendReply(res);
    } catch {
      return { ok: false as const, error: 'Could not reach your node.' };
    }
  }

  async function action(url: string, method: 'POST' | 'DELETE', errMsg: string) {
    setError('');
    const res = await fetch(url, { method });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || errMsg);
      return;
    }

    await fetchPeers();
  }

  // Send your current card to one friend now, outside the retry schedule.
  async function sendCard(peer: Peer) {
    setError('');
    const res = await fetch(`/peers/${peer.id}/send-card`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));

    // Load the list first: a good load clears the error line.
    await fetchPeers();

    if (!res.ok) {
      setError(`Could not send your card to ${peer.nickname}: ${data.cardLastError || data.error || 'unknown error'}`);
    }
  }

  // Destructive actions confirm first — a removed peer can only be re-added by
  // swapping codes again.
  async function confirmAction(message: string, url: string, method: 'POST' | 'DELETE', errMsg: string) {
    if (!window.confirm(message)) return;

    await action(url, method, errMsg);
  }

  // The same button in each list. A removed friend must swap codes again to come back.
  function removeButton(p: Peer) {
    return (
      <button
        type="button"
        {...friendRow(p).control('remove')}
        onClick={() =>
          confirmAction(
            `Remove ${p.nickname}? To be friends again, you and ${p.nickname} add each other's code again.`,
            `/peers/${p.id}`,
            'DELETE',
            `Could not remove ${p.nickname}.`,
          )
        }
      >
        Remove
      </button>
    );
  }

  const trusted = peers.filter((p) => p.status === 'trusted');
  const invited = peers.filter(
    (p) => p.status === 'invited' || p.status === 'invite_failed' || p.status === 'card_pending',
  );
  const blocked = peers.filter((p) => p.status === 'blocked');

  // Loading is mutually exclusive with the sections below: otherwise the
  // sections render their empty text and the list of parts shows counts of 0 while
  // we're still fetching — asserting "no friends" before we actually know.
  if (loading) return <PageLoading title="Friends" />;

  return (
    <>
      <h1>Friends</h1>

      <nav aria-label="On this page">
        <ul>
          <li>
            <a href="#add-friend">Add a friend</a>
          </li>
          <li>
            <a href="#friends">Your friends ({trusted.length})</a>
          </li>
          <li>
            <a href="#waiting">Waiting ({invited.length})</a>
          </li>
          <li>
            <a href="#blocked">Blocked ({blocked.length})</a>
          </li>
        </ul>
      </nav>

      {error && <p role="alert">{error}</p>}

      <AddFriend submit={addFriend} ownCodeText={ownCodeText} onAdded={() => void fetchPeers()} />

      <section id="friends">
        <h2>Your friends</h2>
        <p>
          Your node sends each friend your card, which holds your public address. It sends the card again when the
          address changes.
        </p>
        {trusted.length === 0 ? (
          <p>No friends yet.</p>
        ) : (
          <ul>
            {trusted.map((p) => (
              <li key={p.id}>
                <strong id={friendRow(p).nameId}>{p.nickname}</strong> {p.endpoints[0] && <code>{p.endpoints[0]}</code>}{' '}
                <CardStatus peer={p} />{' '}
                {!p.cardUpToDate && (
                  <>
                    <button type="button" {...friendRow(p).control('send-card')} onClick={() => sendCard(p)}>
                      Send card
                    </button>{' '}
                  </>
                )}
                <button
                  type="button"
                  {...friendRow(p).control('block')}
                  onClick={() =>
                    confirmAction(
                      `Block ${p.nickname}? ${p.nickname} can not use your services.`,
                      `/peers/${p.id}/block`,
                      'POST',
                      `Could not block ${p.nickname}.`,
                    )
                  }
                >
                  Block
                </button>{' '}
                {removeButton(p)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="waiting">
        <h2>Waiting</h2>
        <p>You added them. They become friends when they add you too.</p>
        {invited.length === 0 ? (
          <p>No one is waiting.</p>
        ) : (
          <ul>
            {invited.map((p) => (
              <li key={p.id}>
                <strong id={friendRow(p).nameId}>{p.nickname}</strong> {p.endpoints[0] && <code>{p.endpoints[0]}</code>}{' '}
                {(p.status === 'invite_failed' || p.status === 'card_pending') && (
                  <>
                    <InviteRetryStatus peer={p} />{' '}
                    <button
                      type="button"
                      {...friendRow(p).control('retry')}
                      onClick={() =>
                        action(`/peers/${p.id}/retry`, 'POST', `Could not send your code to ${p.nickname} again.`)
                      }
                    >
                      Retry
                    </button>
                  </>
                )}{' '}
                {/* Your node can block only a friend whose node answered "not yet". */}
                {p.status === 'invited' && (
                  <>
                    <button
                      type="button"
                      {...friendRow(p).control('block')}
                      onClick={() =>
                        confirmAction(
                          `Block ${p.nickname}? ${p.nickname} can not become your friend.`,
                          `/peers/${p.id}/block`,
                          'POST',
                          `Could not block ${p.nickname}.`,
                        )
                      }
                    >
                      Block
                    </button>{' '}
                  </>
                )}
                {removeButton(p)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="blocked">
        <h2>Blocked</h2>
        <p>A blocked node can not use your services, and can not become your friend.</p>
        {blocked.length === 0 ? (
          <p>No one is blocked.</p>
        ) : (
          <ul>
            {blocked.map((p) => (
              <li key={p.id}>
                <strong id={friendRow(p).nameId}>{p.nickname}</strong>{' '}
                <button
                  type="button"
                  {...friendRow(p).control('unblock')}
                  onClick={() => action(`/peers/${p.id}/unblock`, 'POST', `Could not unblock ${p.nickname}.`)}
                >
                  Unblock
                </button>{' '}
                {removeButton(p)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
