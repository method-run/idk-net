import { useState, useEffect } from 'react';

interface Entry {
  id: string;
  author: string;
  body: string;
  source: string;
  createdAt: string;
}

interface Peer {
  id: string;
  nickname: string;
  hashDomain: string;
  status: string;
}

// Vite sets BASE_URL from the `base` config in vite.config.ts.
const API_BASE = import.meta.env.BASE_URL;

export function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [selectedPeer, setSelectedPeer] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState(false);

  async function fetchEntries() {
    try {
      const response = await fetch(`${API_BASE}entries`);

      if (!response.ok) {
        setLoadError(true);
        return;
      }

      const data = await response.json();
      setEntries(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }

  async function fetchPeers() {
    try {
      const response = await fetch('/peers');

      if (!response.ok) return;

      const data: Peer[] = await response.json();
      setPeers(data.filter(p => p.status === 'trusted'));
    } catch {
      // Peers are optional — dropdown just won't show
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
      const payload: { body: string; targetDomain?: string } = { body };

      if (selectedPeer) {
        payload.targetDomain = selectedPeer;
      }

      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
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

      if (selectedPeer) {
        const peerName = peers.find(p => p.hashDomain === selectedPeer)?.nickname || selectedPeer;
        setSuccess(`Entry posted to ${peerName}'s guestbook!`);
      } else {
        await fetchEntries();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <h1>Guestbook</h1>

      {error && <p role="alert" style={{ color: 'red' }}>Error: {error}</p>}
      {success && <p role="status" style={{ color: 'green' }}>Success: {success}</p>}

      <form onSubmit={handleSubmit}>
        {peers.length > 0 && (
          <label>
            Post to:
            <select
              value={selectedPeer}
              onChange={(e) => { setSelectedPeer(e.target.value); setSuccess(''); }}
            >
              <option value="">My Guestbook</option>
              {peers.map((peer) => (
                <option key={peer.hashDomain} value={peer.hashDomain}>
                  {peer.nickname}'s Guestbook
                </option>
              ))}
            </select>
          </label>
        )}
        <label htmlFor="body">Your message</label>
        <textarea
          id="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write something..."
          required
        />
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : selectedPeer ? 'Send to Peer' : 'Sign Guestbook'}
        </button>
      </form>

      <section>
        <h2>Entries</h2>
        {loadError ? (
          <p role="alert">Error: Failed to load entries. Please try refreshing.</p>
        ) : entries.length === 0 ? (
          <p>No entries yet. Be the first to sign!</p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.author}</strong>: {entry.body}
                <time dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
