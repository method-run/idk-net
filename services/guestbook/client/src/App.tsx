import { useState, useEffect } from 'react';

interface Entry {
  id: string;
  author: string;
  body: string;
  source: string;
  createdAt: string;
}

// Vite sets BASE_URL from the `base` config in vite.config.ts.
const API_BASE = import.meta.env.BASE_URL;

export function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function fetchEntries() {
    const response = await fetch(`${API_BASE}entries`);

    if (!response.ok) {
      setError('Failed to load entries');
      return;
    }

    const data = await response.json();
    setEntries(data);
  }

  useEffect(() => {
    fetchEntries();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });

      if (!response.ok) {
        const data = await response.json();
        setError(data.error || 'Failed to submit entry');
        return;
      }

      setBody('');
      await fetchEntries();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <h1>Guestbook</h1>

      {error && <p role="alert">{error}</p>}

      <form onSubmit={handleSubmit}>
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
        {entries.length === 0 ? (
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
