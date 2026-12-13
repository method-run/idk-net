import { useState, useEffect } from 'react';
import { useTitle } from '../hooks/useTitle.ts';
import { QrScanner } from './QrScanner.tsx';

interface Peer {
  id: string;
  nickname: string;
  publicKey: string;
  status: 'trusted' | 'blocked' | 'pending_inbound' | 'invited' | 'invite_failed';
  endpoints: string[];
  notes: string | null;
  addedAt: string;
  // Whether this friend confirmed your current contact card, and when your node tries again.
  cardUpToDate?: boolean;
  cardNextAttemptAt?: string | null;
  cardLastError?: string | null;
}

/** Say whether a friend has your latest card, and when your node tries again if not. */
function CardStatus({ peer }: { peer: Peer }) {
  if (peer.cardUpToDate) {
    return <small>Has your latest card</small>;
  }

  const nextTry = peer.cardNextAttemptAt
    ? new Date(peer.cardNextAttemptAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <small>
      {nextTry ? `Not yet. Next try at ${nextTry}.` : 'Not yet. Sending soon.'}
      {peer.cardLastError && ` Last error: ${peer.cardLastError}`}
    </small>
  );
}

export function Peers() {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [cardInput, setCardInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState('');
  // Shown under the add form, where you are looking when you add a peer.
  const [addError, setAddError] = useState('');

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
  }, []);

  // Put a scanned card in the form, so you check it and add it the same way as a
  // pasted card.
  function handleScan(text: string) {
    setScanning(false);
    setAddError('');
    setScanned('');

    let card: unknown;

    try {
      card = JSON.parse(text);
    } catch {
      card = null;
    }

    if (!card || typeof card !== 'object' || Array.isArray(card)) {
      setAddError('That QR code is not a contact card.');
      return;
    }

    const nickname = 'nickname' in card && typeof card.nickname === 'string' ? card.nickname : 'your friend';
    setCardInput(JSON.stringify(card, null, 2));
    setScanned(`Scanned ${nickname}'s card. Check it, then add the peer.`);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAddError('');

    let contactCard;

    try {
      contactCard = JSON.parse(cardInput);
    } catch {
      setAddError('Invalid JSON');
      return;
    }

    const payload: { contactCard: unknown; note?: string } = { contactCard };

    if (noteInput.trim()) payload.note = noteInput.trim();

    const res = await fetch('/peers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setAddError(data.error || 'Failed to add peer');
      return;
    }

    setCardInput('');
    setNoteInput('');
    setScanned('');
    await fetchPeers();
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
  // re-exchanging contact cards in person.
  async function confirmAction(message: string, url: string, method: 'POST' | 'DELETE', errMsg: string) {
    if (!window.confirm(message)) return;

    await action(url, method, errMsg);
  }

  const inbound = peers.filter((p) => p.status === 'pending_inbound');
  const trusted = peers.filter((p) => p.status === 'trusted');
  const invited = peers.filter((p) => p.status === 'invited' || p.status === 'invite_failed');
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
            <a href="#inbound">Pending inbound ({inbound.length})</a>
          </li>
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

      <section id="inbound">
        <h3>Pending inbound</h3>
        {inbound.length === 0 ? (
          <p>None.</p>
        ) : (
          <ul>
            {inbound.map((p) => (
              <li key={p.id}>
                <strong>{p.nickname}</strong> <small>{p.publicKey.slice(0, 16)}…</small>
                {p.notes && <p>{p.notes}</p>}
                <button onClick={() => action(`/peers/${p.id}/accept`, 'POST', 'Failed to accept')}>Accept</button>{' '}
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
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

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
                      `Remove ${p.nickname}? You'd need to exchange contact cards again to reconnect.`,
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

        <h4>Add peer</h4>
        {scanning ? (
          <QrScanner onResult={handleScan} onCancel={() => setScanning(false)} />
        ) : (
          <p>
            <button type="button" onClick={() => setScanning(true)}>
              Scan their code
            </button>{' '}
            Or paste their contact card below.
          </p>
        )}
        {scanned && <p role="status">{scanned}</p>}
        <form onSubmit={handleAdd}>
          <div>
            <label htmlFor="peer-card">Contact card JSON</label>
            <textarea id="peer-card" value={cardInput} onChange={(e) => setCardInput(e.target.value)} required />
          </div>
          <div>
            <label htmlFor="peer-note">Note (optional)</label>
            <input id="peer-note" value={noteInput} onChange={(e) => setNoteInput(e.target.value)} />
          </div>
          <button type="submit">Add</button>
        </form>
        {addError && <p role="alert">{addError}</p>}
      </section>

      <section id="invited">
        <h3>Invited</h3>
        {invited.length === 0 ? (
          <p>None.</p>
        ) : (
          <ul>
            {invited.map((p) => (
              <li key={p.id}>
                <strong>{p.nickname}</strong> {p.endpoints[0] && <code>{p.endpoints[0]}</code>}{' '}
                {p.status === 'invite_failed' && <small>(failed)</small>}{' '}
                <button onClick={() => action(`/peers/${p.id}/retry`, 'POST', 'Failed to retry')}>Retry</button>{' '}
                <button
                  onClick={() =>
                    confirmAction(
                      `Remove ${p.nickname}? You'd need to exchange contact cards again to reconnect.`,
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
                      `Remove ${p.nickname}? You'd need to exchange contact cards again to reconnect.`,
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
