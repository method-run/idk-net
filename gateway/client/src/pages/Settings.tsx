import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { useTitle } from '../hooks/useTitle.ts';
import { useAppContext } from '../context.tsx';

interface Identity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: {
    version: number;
    nickname: string;
    public_key: string;
    hash_domain: string;
    endpoints: string[];
    tls_fingerprint?: string;
  };
}

interface Peer {
  id: string;
  nickname: string;
  publicKey: string;
  status: string;
  addedAt: string;
}

interface DuckdnsStatus {
  hostname: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

// RFC 1918 private ranges + loopback + link-local + CGNAT — anything the public
// internet can't route to us at, so STUN candidates from these addresses aren't
// the public IP an external peer would dial.
const PRIVATE_IPV4_PATTERN =
  /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

const STUN_TIMEOUT_MS = 5000;

/**
 * Resolve to the host's public IPv4 by collecting ICE candidates from a STUN server.
 * Used by the Detect IP button on the Settings page; rejects on timeout or no public candidate.
 *
 * @complexity O(1) plus the WebRTC handshake round-trip
 */
async function detectPublicIpViaStun(): Promise<string> {
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  });

  pc.createDataChannel('');
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pc.close();
      reject(new Error('STUN detection timed out'));
    }, STUN_TIMEOUT_MS);

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;

      const match = event.candidate.candidate.match(/(?:\d{1,3}\.){3}\d{1,3}/);

      if (match && !PRIVATE_IPV4_PATTERN.test(match[0])) {
        clearTimeout(timeout);
        pc.close();
        resolve(match[0]);
      }
    };
  });
}

export function Settings() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [nickname, setNickname] = useState('');
  const [nodeUrl, setNodeUrl] = useState('');
  const [detectingIp, setDetectingIp] = useState(false);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peerCardJson, setPeerCardJson] = useState('');
  const [peerNote, setPeerNote] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [duckdnsStatus, setDuckdnsStatus] = useState<DuckdnsStatus | null>(null);
  const [duckdnsHostnameInput, setDuckdnsHostnameInput] = useState('');
  const [duckdnsTokenInput, setDuckdnsTokenInput] = useState('');
  const [duckdnsBusy, setDuckdnsBusy] = useState(false);
  const { refreshIdentity } = useAppContext();

  const STATUS_LABELS: Record<string, string> = {
    trusted: 'Trusted',
    blocked: 'Blocked',
    pending_inbound: 'Pending (inbound)',
    invited: 'Invited',
    invite_failed: 'Invite Failed',
  };

  useTitle('Settings');

  async function fetchIdentity() {
    const response = await fetch('/identity');

    if (!response.ok) {
      setError('Failed to load identity');
      return;
    }

    const data = await response.json();
    setIdentity(data);
    setNickname(data.nickname);
    setNodeUrl(data.nodeUrl || '');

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

  async function fetchDuckdnsStatus() {
    const response = await fetch('/identity/duckdns');

    if (response.ok) {
      const status = (await response.json()) as DuckdnsStatus | null;
      setDuckdnsStatus(status);

      if (status) {
        setDuckdnsHostnameInput(status.hostname);
        // Token is never returned by the server; leave the field empty so the
        // admin has to consciously re-enter it to change anything.
      }
    }
  }

  async function handleSaveDuckdns() {
    setError('');
    setDuckdnsBusy(true);

    try {
      const response = await fetch('/identity/duckdns', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostname: duckdnsHostnameInput.trim(),
          token: duckdnsTokenInput.trim(),
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error || 'Failed to save Duck DNS config');
        return;
      }

      setDuckdnsTokenInput('');
      await fetchDuckdnsStatus();
      // Endpoint may have changed if this is a fresh DuckDNS config; refresh.
      await fetchIdentity();
    } finally {
      setDuckdnsBusy(false);
    }
  }

  async function handleClearDuckdns() {
    setError('');
    setDuckdnsBusy(true);

    try {
      const response = await fetch('/identity/duckdns', { method: 'DELETE' });

      if (!response.ok) {
        setError('Failed to clear Duck DNS config');
        return;
      }

      setDuckdnsHostnameInput('');
      setDuckdnsTokenInput('');
      await fetchDuckdnsStatus();
      await fetchIdentity();
    } finally {
      setDuckdnsBusy(false);
    }
  }

  async function handleCheckDuckdns() {
    setError('');
    setDuckdnsBusy(true);

    try {
      const response = await fetch('/identity/duckdns/check', { method: 'POST' });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error || 'Failed to check Duck DNS');
        return;
      }

      await fetchDuckdnsStatus();
    } finally {
      setDuckdnsBusy(false);
    }
  }

  useEffect(() => {
    fetchIdentity();
    fetchPeers();
    fetchDuckdnsStatus();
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
    await refreshIdentity();
  }

  async function handleSaveNodeUrl() {
    setError('');

    const response = await fetch('/identity/node-url', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeUrl }),
    });

    if (!response.ok) {
      try {
        const data = await response.json();
        setError(data.error || 'Failed to update node URL');
      } catch {
        setError('Failed to update node URL');
      }

      return;
    }

    await fetchIdentity();
  }

  async function handleDetectIp() {
    setDetectingIp(true);
    setError('');

    try {
      const ip = await detectPublicIpViaStun();

      // Reuse the scheme/port the server already advertises so detection matches
      // the running configuration (e.g. https://...:8443) instead of hardcoding defaults
      // that may not match a custom IDK_HTTPS_PORT. Button is disabled in the render
      // path when no advertised endpoint exists; this guard is defensive only.
      const template = identity?.contactCard.endpoints[0];

      if (!template) {
        setError('Set a public endpoint first to enable IP auto-detection.');
        return;
      }

      const url = new URL(template);
      url.hostname = ip;
      // URL.toString() appends a trailing slash on root paths; strip for cleanliness.
      setNodeUrl(url.toString().replace(/\/$/, ''));
    } catch {
      setError('Could not detect public IP. Enter it manually.');
    } finally {
      setDetectingIp(false);
    }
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

  async function handlePeerAction(url: string, method: 'POST' | 'DELETE', errorMessage: string) {
    setError('');

    try {
      const response = await fetch(url, { method });

      if (!response.ok) {
        const data = await response.json();
        setError(data.error || errorMessage);
        return;
      }
    } catch {
      setError(errorMessage);
      return;
    }

    await fetchPeers();
  }

  return (
    <>
      <h2>Settings</h2>

      {error && <p role="alert">{error}</p>}

      {identity && (
        <section>
          <h3>This Node</h3>
          <dl>
            <dt>Admin UI</dt>
            <dd>
              <code>{window.location.origin}</code>{' '}
              <small>(the URL you typed into your browser; depending on your setup, may also be reachable on your LAN IP at this port)</small>
            </dd>

            <dt>Public Endpoint</dt>
            <dd>
              {identity.contactCard.endpoints[0] ? (
                <code>{identity.contactCard.endpoints[0]}</code>
              ) : (
                <em>
                  Not set — peers can't reach this node until you configure it{' '}
                  <a href="#node-url">in the Public Endpoint field below</a>.
                </em>
              )}{' '}
              <small>(the URL your peers connect to)</small>
            </dd>

            <dt>Hash Domain</dt>
            <dd>
              <code>{identity.contactCard.hash_domain}.idknet</code>{' '}
              <small>(your node's address inside the idk-net mesh — derived from your public key, not registered anywhere)</small>
            </dd>

            <dt>Public Key</dt>
            <dd><code>{identity.publicKey}</code></dd>
          </dl>
        </section>
      )}

      {identity && (
        <section>
          <h3>Node Identity</h3>

          <label htmlFor="nickname">Nickname</label>
          <input
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
          <button onClick={handleSaveNickname}>Save Nickname</button>

          <label htmlFor="node-url">Update Public Endpoint</label>
          <input
            id="node-url"
            value={nodeUrl}
            onChange={(e) => setNodeUrl(e.target.value)}
            placeholder="https://your-public-ip:8443"
          />
          <button onClick={handleSaveNodeUrl}>Save Endpoint</button>
          <button
            onClick={handleDetectIp}
            disabled={detectingIp || !identity?.contactCard.endpoints[0]}
          >
            {detectingIp ? 'Detecting...' : 'Detect IP'}
          </button>{' '}
          <small>(replaces hostname while keeping the current endpoint's scheme and port)</small>

          <p>
            <small>
              Can't open a port on your router? Try{' '}
              <code>npm run upnp</code> for automatic UPnP forwarding, or see{' '}
              <a
                href="https://codeberg.org/pixelbandito/idk-net/src/branch/main/docs/TUNNEL_OPTIONS.md"
                target="_blank"
                rel="noopener noreferrer"
              >
                tunnel options
              </a>{' '}
              (bore, Tor, Cloudflare, Tailscale) for reaching your node through a relay.
            </small>
          </p>

          <h4>Dynamic DNS (Duck DNS)</h4>
          <p>
            <small>
              Optional. If your home IP changes, Duck DNS keeps a free{' '}
              <code>&lt;name&gt;.duckdns.org</code> hostname pointed at your current IP.
              Sign up at{' '}
              <a href="https://www.duckdns.org/" target="_blank" rel="noopener noreferrer">
                duckdns.org
              </a>{' '}
              to claim a name and get your token.
            </small>
          </p>
          {duckdnsStatus && (
            <dl>
              <dt>Hostname</dt>
              <dd>
                <code>{duckdnsStatus.hostname}.duckdns.org</code>
              </dd>
              <dt>Last checked</dt>
              <dd>
                {duckdnsStatus.lastCheckedAt
                  ? new Date(duckdnsStatus.lastCheckedAt).toLocaleString()
                  : 'never'}
              </dd>
              <dt>Last successful update</dt>
              <dd>
                {duckdnsStatus.lastSuccessAt
                  ? new Date(duckdnsStatus.lastSuccessAt).toLocaleString()
                  : 'never'}
              </dd>
              {duckdnsStatus.lastError && (
                <>
                  <dt>Last error</dt>
                  <dd>
                    <code>{duckdnsStatus.lastError}</code>
                  </dd>
                </>
              )}
            </dl>
          )}
          <label htmlFor="duckdns-hostname">Duck DNS hostname</label>
          <input
            id="duckdns-hostname"
            value={duckdnsHostnameInput}
            onChange={(e) => setDuckdnsHostnameInput(e.target.value)}
            placeholder="mynode"
          />{' '}
          <small>.duckdns.org</small>
          <br />
          <label htmlFor="duckdns-token">Token</label>
          <input
            id="duckdns-token"
            type="password"
            value={duckdnsTokenInput}
            onChange={(e) => setDuckdnsTokenInput(e.target.value)}
            placeholder={duckdnsStatus ? 'Enter token to update' : 'paste your Duck DNS token'}
            autoComplete="off"
          />
          <button
            onClick={handleSaveDuckdns}
            disabled={duckdnsBusy || !duckdnsHostnameInput.trim() || !duckdnsTokenInput.trim()}
          >
            {duckdnsBusy ? 'Saving…' : 'Save Duck DNS'}
          </button>
          {duckdnsStatus && (
            <>
              <button onClick={handleCheckDuckdns} disabled={duckdnsBusy}>
                {duckdnsBusy ? 'Checking…' : 'Check now'}
              </button>
              <button onClick={handleClearDuckdns} disabled={duckdnsBusy}>
                Disconnect Duck DNS
              </button>
            </>
          )}

          <h4>Contact Card</h4>
          <button onClick={handleCopyCard}>{copied ? 'Copied!' : 'Copy contact card JSON'}</button>{' '}
          <small>(share this with peers so they can add you)</small>
          {qrDataUrl && (
            <div>
              <img src={qrDataUrl} alt="Contact card QR code" />
            </div>
          )}
          <details>
            <summary>Show raw JSON</summary>
            <pre>{JSON.stringify(identity.contactCard, null, 2)}</pre>
          </details>
        </section>
      )}

      <section>
        <h3>Peers</h3>

        {peers.length === 0 ? (
          <p>No peers yet.</p>
        ) : (
          <ul>
            {peers.map((peer) => (
              <li key={peer.id}>
                <strong>{peer.nickname}</strong> — {peer.publicKey.slice(0, 20)}... [{STATUS_LABELS[peer.status] || peer.status}]
                {peer.status === 'pending_inbound' && (
                  <button onClick={() => handlePeerAction(`/peers/${peer.id}/accept`, 'POST', 'Failed to accept peer')}>Accept</button>
                )}
                {(peer.status === 'invite_failed' || peer.status === 'invited') && (
                  <button onClick={() => handlePeerAction(`/peers/${peer.id}/retry`, 'POST', 'Failed to retry invite')}>Retry</button>
                )}
                {(peer.status === 'trusted' || peer.status === 'pending_inbound') && (
                  <button onClick={() => handlePeerAction(`/peers/${peer.id}/block`, 'POST', 'Failed to block peer')}>Block</button>
                )}
                {peer.status === 'blocked' && (
                  <button onClick={() => handlePeerAction(`/peers/${peer.id}/unblock`, 'POST', 'Failed to unblock peer')}>Unblock</button>
                )}
                <button onClick={() => handlePeerAction(`/peers/${peer.id}`, 'DELETE', 'Failed to remove peer')}>Remove</button>
              </li>
            ))}
          </ul>
        )}

        <h4>Add Peer</h4>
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
    </>
  );
}
