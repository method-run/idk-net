import { useState, useEffect } from 'react';
import { useParams, Link } from '@tanstack/react-router';
import type { Entry } from '../types.ts';

const API_BASE = import.meta.env.BASE_URL;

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
        const response = await fetch('/peers');

        if (!response.ok) return;

        const peers = await response.json();
        const peer = peers.find((p: { hashDomain: string }) => p.hashDomain === hashDomain);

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
    const name = peerNickname || hashDomain;
    document.title = `${name}'s Guestbook — IDK-Net`;

    return () => {
      document.title = 'Guestbook — IDK-Net';
    };
  }, [peerNickname, hashDomain]);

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
      const name = peerNickname || hashDomain;
      setSuccess(`Entry posted to ${name}'s guestbook!`);
      await fetchPeerEntries();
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
      </form>

      <section>
        <h3>Entries</h3>
        {loading ? (
          <p>Loading entries...</p>
        ) : loadError ? (
          <p role="alert">Error: Failed to load entries. Please try refreshing.</p>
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
