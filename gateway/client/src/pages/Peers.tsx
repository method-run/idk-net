import { useState, useEffect } from 'react';
import { useTitle } from '../hooks/useTitle.ts';
import { AddFriend, readAddFriendReply } from './AddFriend.tsx';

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

export function Peers() {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // Your own code text, so the add box can catch your own code and show yours after an add.
  const [ownCodeText, setOwnCodeText] = useState<string | null>(null);

  useTitle('Peers');

  async function fetchPeers() {
    try {
      const res = await fetch('/peers');

      if (res.ok) {
        setPeers(await res.json());
        setError('');
      } else {
        setError('Failed to load peers');
      }
    } catch {
      setError('Failed to load peers');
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

  const trusted = peers.filter((p) => p.status === 'trusted');
  const invited = peers.filter(
    (p) => p.status === 'invited' || p.status === 'invite_failed' || p.status === 'card_pending',
  );
  const blocked = peers.filter((p) => p.status === 'blocked');

  // Loading is mutually exclusive with the sections below: otherwise the four
  // sections render "None." and the nav shows counts of 0 while we're still
  // fetching — asserting "no peers" before we actually know.
  if (loading) {
    return (
      <>
        <h2>Peers</h2>
        <p role="status">Loading…</p>
      </>
    );
  }

  return (
    <>
      <h2>Peers</h2>

      <nav>
        <ul>
          <li>
            <a href="#trusted">Trusted ({trusted.length})</a>
          </li>
          <li>
            <a href="#invited">Invited ({invited.length})</a>
          </li>
          <li>
            <a href="#blocked">Blocked ({blocked.length})</a>
          </li>
        </ul>
      </nav>

      {error && <p role="alert">{error}</p>}

      <AddFriend submit={addFriend} ownCodeText={ownCodeText} onAdded={() => void fetchPeers()} />

      <section id="trusted">
        <h3>Trusted</h3>
        {trusted.length === 0 ? (
          <p>None.</p>
        ) : (
          <ul>
            {trusted.map((p) => (
              <li key={p.id}>
                <strong>{p.nickname}</strong> {p.endpoints[0] && <code>{p.endpoints[0]}</code>} <CardStatus peer={p} />{' '}
                {!p.cardUpToDate && (
                  <>
                    <button onClick={() => sendCard(p)}>Send now</button>{' '}
                  </>
                )}
                <button
                  onClick={() =>
                    confirmAction(
                      `Block ${p.nickname}? They'll lose access to your services.`,
                      `/peers/${p.id}/block`,
                      'POST',
                      'Failed to block',
                    )
                  }
                >
                  Block
                </button>{' '}
                <button
                  onClick={() =>
                    confirmAction(
                      `Remove ${p.nickname}? You'd need to swap codes again to reconnect.`,
                      `/peers/${p.id}`,
                      'DELETE',
                      'Failed to remove',
                    )
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="invited">
        <h3>Invited</h3>
        <p>You added them. They become trusted when they add you too.</p>
        {invited.length === 0 ? (
          <p>None.</p>
        ) : (
          <ul>
            {invited.map((p) => (
              <li key={p.id}>
                <strong>{p.nickname}</strong> {p.endpoints[0] && <code>{p.endpoints[0]}</code>}{' '}
                {(p.status === 'invite_failed' || p.status === 'card_pending') && (
                  <>
                    <InviteRetryStatus peer={p} />{' '}
                    <button onClick={() => action(`/peers/${p.id}/retry`, 'POST', 'Failed to retry')}>Retry</button>
                  </>
                )}{' '}
                {/* Your node can block only a friend whose node answered "not yet". */}
                {p.status === 'invited' && (
                  <>
                    <button
                      onClick={() =>
                        confirmAction(
                          `Block ${p.nickname}? Their node can not become your friend while blocked.`,
                          `/peers/${p.id}/block`,
                          'POST',
                          'Failed to block',
                        )
                      }
                    >
                      Block
                    </button>{' '}
                  </>
                )}
                <button
                  onClick={() =>
                    confirmAction(
                      `Remove ${p.nickname}? You'd need to swap codes again to reconnect.`,
                      `/peers/${p.id}`,
                      'DELETE',
                      'Failed to remove',
                    )
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="blocked">
        <h3>Blocked</h3>
        {blocked.length === 0 ? (
          <p>None.</p>
        ) : (
          <ul>
            {blocked.map((p) => (
              <li key={p.id}>
                <strong>{p.nickname}</strong>{' '}
                <button onClick={() => action(`/peers/${p.id}/unblock`, 'POST', 'Failed to unblock')}>Unblock</button>{' '}
                <button
                  onClick={() =>
                    confirmAction(
                      `Remove ${p.nickname}? You'd need to swap codes again to reconnect.`,
                      `/peers/${p.id}`,
                      'DELETE',
                      'Failed to remove',
                    )
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
