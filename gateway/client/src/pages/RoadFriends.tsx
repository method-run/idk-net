import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { deviceFetch } from '../lib/device-rpc.ts';

export interface RoadFriend {
  id: string;
  nickname: string;
  status: 'trusted' | 'invited' | 'invite_failed' | 'card_pending';
  /** Whether this friend has your latest card. */
  cardUpToDate: boolean;
  /** When your node tries again: the invite, or the card. */
  nextAttemptAt: string | null;
}

// The time of the node's next try, for example "14:05", or null when it tries soon.
function nextTryTime(friend: RoadFriend): string | null {
  return friend.nextAttemptAt
    ? new Date(friend.nextAttemptAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
}

function waitingText(friend: RoadFriend): string {
  if (friend.status === 'invited') return 'You added them. They become friends when they add you too.';

  const nextTry = nextTryTime(friend);
  return `Waiting for ${friend.nickname}'s node. ${nextTry ? `Next try at ${nextTry}.` : 'Trying soon.'}`;
}

function cardText(friend: RoadFriend): string {
  if (friend.cardUpToDate) return 'Has your latest card.';

  const nextTry = nextTryTime(friend);
  return nextTry ? `Not your latest card yet. Next try at ${nextTry}.` : 'Not your latest card yet. Sending soon.';
}

/**
 * Load your friends and the invites that wait, from your node, while the phone is connected.
 * DeviceView holds the list, so the Friends button can count what waits.
 *
 * @complexity O(1) network round trip per load
 */
export function useRoadFriends(gatewayUrl: string, keyPair: CryptoKeyPair, connected: boolean) {
  const [friends, setFriends] = useState<RoadFriend[] | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await deviceFetch(gatewayUrl, keyPair, 'GET', '/device-rpc/peers', null);
      setFriends(res.ok ? (((await res.json()) as { peers?: RoadFriend[] }).peers ?? []) : []);
    } catch {
      setFriends([]);
    }
  }, [gatewayUrl, keyPair]);

  useEffect(() => {
    if (connected) void reload();
  }, [connected, reload]);

  return { friends, reload };
}

/**
 * The road screen's Friends page: your friends with their card status and Send card, the
 * invites that wait with Retry, and below them the codes the phone holds. Block and Remove
 * stay on the dashboard. Used by DeviceView.
 *
 * @complexity O(n) in the number of friends
 */
export function RoadFriends({
  gatewayUrl,
  keyPair,
  connected,
  friends,
  reload,
  children,
}: {
  gatewayUrl: string;
  keyPair: CryptoKeyPair;
  connected: boolean;
  friends: RoadFriend[] | null;
  reload: () => Promise<void>;
  /** The codes the phone holds, shown under the invites that wait. */
  children?: ReactNode;
}) {
  const [message, setMessage] = useState('');

  // Ask your node to act on one friend, then say what happened and load the list again.
  async function act(friend: RoadFriend, action: 'retry' | 'send-card') {
    setMessage('');

    try {
      const res = await deviceFetch(gatewayUrl, keyPair, 'POST', `/device-rpc/peers/${friend.id}/${action}`, null);
      const body = (await res.json().catch(() => null)) as { status?: string } | null;

      if (action === 'send-card') {
        setMessage(
          res.ok
            ? `${friend.nickname} has your latest card.`
            : `Couldn't reach ${friend.nickname}'s node. Your node keeps trying.`,
        );
      } else if (res.ok && body?.status === 'trusted') {
        setMessage(`You and ${friend.nickname} are friends.`);
      } else if (res.ok) {
        setMessage(`Sent. You and ${friend.nickname} are friends when they add you too.`);
      } else {
        setMessage(`Still can't reach ${friend.nickname}'s node. Your node keeps trying.`);
      }
    } catch {
      setMessage("Can't reach your node. Try again when you're connected.");
    }

    await reload();
  }

  const trusted = (friends ?? []).filter((f) => f.status === 'trusted');
  const waiting = (friends ?? []).filter((f) => f.status !== 'trusted');

  return (
    <section>
      <h2>Friends</h2>
      {!connected && <p>Can&apos;t reach your node, so this list can&apos;t load.</p>}
      {connected && friends === null && <p>Loading…</p>}
      {message && <p role="status">{message}</p>}
      {connected && friends !== null && trusted.length === 0 && <p>No friends yet.</p>}
      {trusted.length > 0 && (
        <ul aria-label="Friends">
          {trusted.map((f) => (
            <li key={f.id}>
              {f.nickname} <small>{cardText(f)}</small>{' '}
              {!f.cardUpToDate && (
                <button
                  type="button"
                  aria-label={`Send card to ${f.nickname}`}
                  onClick={() => void act(f, 'send-card')}
                >
                  Send card
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {waiting.length > 0 && (
        <>
          <h3>Waiting</h3>
          <ul aria-label="Waiting">
            {waiting.map((f) => (
              <li key={f.id}>
                {f.nickname} <small>{waitingText(f)}</small>{' '}
                {f.status !== 'invited' && (
                  <button type="button" aria-label={`Retry ${f.nickname}`} onClick={() => void act(f, 'retry')}>
                    Retry
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {children}
      <p>To block or remove a friend, use the dashboard at home.</p>
    </section>
  );
}
