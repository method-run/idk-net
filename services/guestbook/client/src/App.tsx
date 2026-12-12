import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import type { Entry } from './types.ts';

interface Friend {
  nickname: string;
  hashDomain: string;
}

const API_BASE = import.meta.env.BASE_URL;

export function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [peers, setPeers] = useState<Friend[]>([]);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  async function fetchEntries() {
    setLoading(true);

    try {
      const response = await fetch(`${API_BASE}entries`);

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

  async function fetchPeers() {
    try {
      // The guestbook server reads the list from the gateway, so this works on the road too.
      const response = await fetch(`${API_BASE}friends`);

      if (!response.ok) return;

      setPeers(await response.json());
    } catch {
      // Peers are optional
    }
  }

  useEffect(() => {
    fetchEntries();
    fetchPeers();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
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
      setSuccess('Entry posted!');
      await fetchEntries();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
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
        <h2>Entries</h2>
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

      {peers.length > 0 && (
        <section>
          <h2>Peer Guestbooks</h2>
          <ul>
            {peers.map((peer) => (
              <li key={peer.hashDomain}>
                <Link to="/peers/$hashDomain" params={{ hashDomain: peer.hashDomain }}>
                  {peer.nickname}'s Guestbook
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
