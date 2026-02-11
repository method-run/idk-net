import { useState, useEffect } from 'react';
import QRCode from 'qrcode';

interface Identity {
  nickname: string;
  publicKey: string;
  contactCard: {
    version: number;
    nickname: string;
    public_key: string;
    endpoints: string[];
  };
}

interface Peer {
  id: string;
  nickname: string;
  publicKey: string;
  status: string;
  addedAt: string;
}

interface SettingsProps {
  onBack: () => void;
  onLogout: () => void;
}

export function Settings({ onBack, onLogout }: SettingsProps) {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [nickname, setNickname] = useState('');
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peerCardJson, setPeerCardJson] = useState('');
  const [peerNote, setPeerNote] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function fetchIdentity() {
    const response = await fetch('/identity');

    if (!response.ok) {
      setError('Failed to load identity');
      return;
    }

    const data = await response.json();
    setIdentity(data);
    setNickname(data.nickname);

    const cardJson = JSON.stringify(data.contactCard, null, 2);
    const dataUrl = await QRCode.toDataURL(cardJson);
    setQrDataUrl(dataUrl);
  }

  async function fetchPeers() {
    const response = await fetch('/peers');

    if (response.ok) {
      setPeers(await response.json());
    }
  }

  useEffect(() => {
    fetchIdentity();
    fetchPeers();
  }, []);

  async function handleSaveNickname() {
    setError('');
    const response = await fetch('/identity/nickname', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
    });

    if (!response.ok) {
      setError('Failed to update nickname');
      return;
    }

    await fetchIdentity();
  }

  async function handleCopyCard() {
    if (!identity) return;

    const cardJson = JSON.stringify(identity.contactCard, null, 2);
    await navigator.clipboard.writeText(cardJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleAddPeer() {
    setError('');

    let contactCard;

    try {
      contactCard = JSON.parse(peerCardJson);
    } catch {
      setError('Invalid JSON');
      return;
    }

    const payload: { contactCard: unknown; note?: string } = { contactCard };

    if (peerNote.trim()) {
      payload.note = peerNote.trim();
    }

    const response = await fetch('/peers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const data = await response.json();
      setError(data.error || 'Failed to add peer');
      return;
    }

    setPeerCardJson('');
    setPeerNote('');
    await fetchPeers();
  }

  async function handleAcceptPeer(id: string) {
    setError('');
    const response = await fetch(`/peers/${id}/accept`, { method: 'POST' });

    if (!response.ok) {
      const data = await response.json();
      setError(data.error || 'Failed to accept peer');
      return;
    }

    await fetchPeers();
  }

  async function handleRetryPeer(id: string) {
    setError('');
    const response = await fetch(`/peers/${id}/retry`, { method: 'POST' });

    if (!response.ok) {
      const data = await response.json();
      setError(data.error || 'Failed to retry invite');
      return;
    }

    await fetchPeers();
  }

  async function handleRemovePeer(id: string) {
    await fetch(`/peers/${id}`, { method: 'DELETE' });
    await fetchPeers();
  }

  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    onLogout();
  }

  return (
    <main>
      <h1>Settings</h1>
      <button onClick={onBack}>Back to Dashboard</button>
      <button onClick={handleLogout}>Log Out</button>

      {error && <p role="alert">{error}</p>}

      {identity && (
        <section>
          <h2>Node Identity</h2>

          <label htmlFor="nickname">Nickname</label>
          <input
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
          <button onClick={handleSaveNickname}>Save Nickname</button>

          <p><strong>Public Key:</strong> <code>{identity.publicKey}</code></p>

          <h3>Contact Card</h3>
          <pre>{JSON.stringify(identity.contactCard, null, 2)}</pre>
          <button onClick={handleCopyCard}>{copied ? 'Copied!' : 'Copy'}</button>

          {qrDataUrl && <img src={qrDataUrl} alt="Contact card QR code" />}
        </section>
      )}

      <section>
        <h2>Peers</h2>

        {peers.length === 0 ? (
          <p>No peers yet.</p>
        ) : (
          <ul>
            {peers.map((peer) => (
              <li key={peer.id}>
                <strong>{peer.nickname}</strong> — {peer.publicKey.slice(0, 20)}... [{peer.status}]
                {peer.status === 'pending_inbound' && (
                  <button onClick={() => handleAcceptPeer(peer.id)}>Accept</button>
                )}
                {(peer.status === 'invite_failed' || peer.status === 'invited') && (
                  <button onClick={() => handleRetryPeer(peer.id)}>Retry</button>
                )}
                <button onClick={() => handleRemovePeer(peer.id)}>Remove</button>
              </li>
            ))}
          </ul>
        )}

        <h3>Add Peer</h3>
        <textarea
          id="peer-card"
          value={peerCardJson}
          onChange={(e) => setPeerCardJson(e.target.value)}
          placeholder="Paste contact card JSON..."
        />
        <label htmlFor="peer-note">Note (optional)</label>
        <input
          id="peer-note"
          value={peerNote}
          onChange={(e) => setPeerNote(e.target.value)}
          placeholder="Say hello..."
        />
        <button onClick={handleAddPeer}>Add Peer</button>
      </section>
    </main>
  );
}
