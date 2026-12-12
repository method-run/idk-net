import { useState, useEffect } from 'react';
import { useParams, Link } from '@tanstack/react-router';
import type { Entry } from '../types.ts';

const API_BASE = import.meta.env.BASE_URL;

// A friend's node on the internet answers in about a second. After this long,
// say that we are still trying, so the page does not look stuck.
const SLOW_FRIEND_MS = 2_000;

/**
 * True after `active` has stayed true for SLOW_FRIEND_MS; false again when it ends.
 * Lets the page say "Trying to reach…" only when a friend's node is slow.
 *
 * @complexity O(1)
 */
function useSlow(active: boolean): boolean {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }

    const timer = setTimeout(() => setSlow(true), SLOW_FRIEND_MS);

    return () => clearTimeout(timer);
  }, [active]);

  return slow;
}

export function PeerGuestbook() {
  const { hashDomain } = useParams({ from: '/peers/$hashDomain' });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [peerNickname, setPeerNickname] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const slowLoad = useSlow(loading);
  const slowSubmit = useSlow(submitting);
  const name = peerNickname || hashDomain;
  const unreachable = `Couldn't reach ${name}. Their node may be off, or their address may have changed. Try again later.`;

  async function fetchPeerEntries() {
    setLoading(true);

    try {
      const response = await fetch(`${API_BASE}entries/peer/${hashDomain}`);

      if (!response.ok) {
        setLoadError(true);
        return;
      }

      setEntries(await response.json());
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    async function fetchPeerNickname() {
      try {
        const response = await fetch(`${API_BASE}friends`);

        if (!response.ok) return;

        const friends: Array<{ nickname: string; hashDomain: string }> = await response.json();
        const peer = friends.find((p) => p.hashDomain === hashDomain);

        if (peer) {
          setPeerNickname(peer.nickname);
        }
      } catch {
        // Nickname is best-effort
      }
    }

    fetchPeerEntries();
    fetchPeerNickname();
  }, [hashDomain]);

  useEffect(() => {
    document.title = `${name}'s Guestbook — IDK-Net`;

    return () => {
      document.title = 'Guestbook — IDK-Net';
    };
  }, [name]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body, targetDomain: hashDomain }),
      });

      if (response.status === 502) {
        setError(unreachable);
        return;
      }

      if (!response.ok) {
        try {
          const data = await response.json();
          setError(data.error || 'Failed to submit entry');
        } catch {
          setError('Failed to submit entry');
        }

        return;
      }

      setBody('');
      setSuccess(`Entry posted to ${name}'s guestbook!`);
      await fetchPeerEntries();
    } catch {
      setError(unreachable);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <nav>
        <Link to="/">← Back to your guestbook</Link>
      </nav>

      <h2>{peerNickname ? `${peerNickname}'s Guestbook` : `Guestbook (${hashDomain})`}</h2>

      {error && (
        <p role="alert" style={{ color: 'red' }}>
          Error: {error}
        </p>
      )}
      {success && (
        <p role="status" style={{ color: 'green' }}>
          Success: {success}
        </p>
      )}

      <form onSubmit={handleSubmit}>
        <label htmlFor="body">Sign this guestbook</label>
        <textarea
          id="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write something..."
          required
        />
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : 'Sign Guestbook'}
        </button>
        {slowSubmit && <p role="status">Trying to reach {name}…</p>}
      </form>

      <section>
        <h3>Entries</h3>
        {loading ? (
          <p role="status">{slowLoad ? `Trying to reach ${name}…` : 'Loading entries...'}</p>
        ) : loadError ? (
          <div role="alert">
            <p>{unreachable}</p>
            <button type="button" onClick={fetchPeerEntries}>
              Try again
            </button>
          </div>
        ) : entries.length === 0 ? (
          <p>No entries yet. Be the first to sign!</p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.author}</strong>: {entry.body}
                <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
