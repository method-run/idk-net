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

interface ConnectivityState {
  lastCheckedAt: string | null;
  lastDetectedIp: string | null;
  duckdns: DuckdnsStatus | null;
}

interface NotificationConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpFrom: string;
  notifyEmailTo: string;
  lastSentAt: string | null;
  lastSendError: string | null;
}

interface WebhookState {
  url: string | null;
  lastFiredAt: string | null;
  lastError: string | null;
  lastAddress: string | null;
  lastKind: 'ip' | 'duckdns' | null;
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
  const [connectivity, setConnectivity] = useState<ConnectivityState | null>(null);
  const [connectivityChecking, setConnectivityChecking] = useState(false);
  const [duckdnsStatus, setDuckdnsStatus] = useState<DuckdnsStatus | null>(null);
  const [duckdnsHostnameInput, setDuckdnsHostnameInput] = useState('');
  const [duckdnsTokenInput, setDuckdnsTokenInput] = useState('');
  const [duckdnsBusy, setDuckdnsBusy] = useState(false);
  const [notification, setNotification] = useState<NotificationConfig | null>(null);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUsername, setSmtpUsername] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [notifyEmailTo, setNotifyEmailTo] = useState('');
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationStatus, setNotificationStatus] = useState<string | null>(null);
  const [webhook, setWebhook] = useState<WebhookState | null>(null);
  const [webhookUrlInput, setWebhookUrlInput] = useState('');
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  // Inline error specific to the webhook section. Distinct from the page-level
  // `error` state so feedback appears next to the failing control, not off-screen
  // at the top of the long Settings page.
  const [webhookError, setWebhookError] = useState<string | null>(null);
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

  async function fetchConnectivity() {
    const response = await fetch('/identity/connectivity');

    if (response.ok) {
      setConnectivity((await response.json()) as ConnectivityState | null);
    }
  }

  async function fetchNotification() {
    const response = await fetch('/identity/notifications');

    if (!response.ok) return;

    const config = (await response.json()) as NotificationConfig | null;
    setNotification(config);

    if (config) {
      setSmtpHost(config.smtpHost);
      setSmtpPort(String(config.smtpPort));
      setSmtpSecure(config.smtpSecure);
      setSmtpUsername(config.smtpUsername);
      setSmtpFrom(config.smtpFrom);
      setNotifyEmailTo(config.notifyEmailTo);
      // Password never returned by server — admin must re-enter to change it.
    }
  }

  async function handleSaveNotification() {
    setError('');
    setNotificationStatus(null);
    setNotificationBusy(true);

    try {
      const portNum = parseInt(smtpPort, 10);

      if (Number.isNaN(portNum) || portNum < 1 || portNum > 65535) {
        setError('SMTP port must be a number between 1 and 65535');
        return;
      }

      const payload: Record<string, unknown> = {
        smtpHost: smtpHost.trim(),
        smtpPort: portNum,
        smtpSecure,
        smtpUsername: smtpUsername.trim(),
        smtpFrom: smtpFrom.trim(),
        notifyEmailTo: notifyEmailTo.trim(),
      };

      // Only include password when admin actually typed one. Lets us update other
      // fields without re-entering the password every time.
      if (smtpPassword.length > 0) {
        payload.smtpPassword = smtpPassword;
      }

      const response = await fetch('/identity/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error || 'Failed to save notification config');
        return;
      }

      setSmtpPassword('');
      await fetchNotification();
      setNotificationStatus('Saved.');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function handleClearNotification() {

    if (!window.confirm('Disconnect email notifications? You\'ll need to re-enter your SMTP credentials to set it up again.')) {
      return;
    }

    setError('');
    setNotificationStatus(null);
    setNotificationBusy(true);

    try {
      const response = await fetch('/identity/notifications', { method: 'DELETE' });

      if (!response.ok) {
        setError('Failed to clear notification config');
        return;
      }

      setNotification(null);
      setSmtpHost('');
      setSmtpPort('587');
      setSmtpSecure(true);
      setSmtpUsername('');
      setSmtpPassword('');
      setSmtpFrom('');
      setNotifyEmailTo('');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function fetchWebhook() {
    const response = await fetch('/identity/webhook');

    if (!response.ok) return;

    const state = (await response.json()) as WebhookState;
    setWebhook(state);
    setWebhookUrlInput(state.url ?? '');
  }

  async function handleSaveWebhook() {
    setWebhookError(null);
    setWebhookStatus(null);
    setWebhookBusy(true);

    try {
      const response = await fetch('/identity/webhook', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: webhookUrlInput.trim() }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setWebhookError(data.error || 'Failed to save webhook URL');
        return;
      }

      await fetchWebhook();
      setWebhookStatus('Saved.');
    } finally {
      setWebhookBusy(false);
    }
  }

  async function handleClearWebhook() {

    if (!window.confirm('Disconnect this webhook? You\'ll need to re-enter the URL to use it again.')) {
      return;
    }

    setWebhookError(null);
    setWebhookStatus(null);
    setWebhookBusy(true);

    try {
      const response = await fetch('/identity/webhook', { method: 'DELETE' });

      if (!response.ok) {
        setWebhookError('Failed to clear webhook');
        return;
      }

      setWebhook(null);
      setWebhookUrlInput('');
    } finally {
      setWebhookBusy(false);
    }
  }

  async function handleTestWebhook() {
    setWebhookError(null);
    setWebhookStatus(null);
    setWebhookBusy(true);

    try {
      const response = await fetch('/identity/webhook/test', { method: 'POST' });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setWebhookError(data.error || 'Test fire failed');
        // Test fires that hit the receiver and got a non-2xx still update
        // lastFiredAt/lastError on the server — refresh to reflect that.
        await fetchWebhook();
      } else {
        setWebhookStatus('Test webhook delivered.');
        // Refresh so lastFiredAt updates in the status panel.
        setWebhook(data);
      }
    } finally {
      setWebhookBusy(false);
    }
  }

  async function handleTestNotification() {
    setError('');
    setNotificationStatus(null);
    setNotificationBusy(true);

    try {
      const response = await fetch('/identity/notifications/test', { method: 'POST' });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error || 'Test send failed');
      } else {
        setNotificationStatus('Test email sent.');
      }

      // Refresh status so lastSentAt / lastSendError reflect this attempt.
      await fetchNotification();
    } finally {
      setNotificationBusy(false);
    }
  }

  async function handleConnectivityCheck() {
    setError('');
    setConnectivityChecking(true);

    try {
      const response = await fetch('/identity/connectivity/check', { method: 'POST' });

      if (!response.ok) {
        setError('Connectivity check failed');
        return;
      }

      setConnectivity((await response.json()) as ConnectivityState | null);
      // Detected IP changes may have triggered an auto-update of nodeUrl + a
      // contact-card broadcast; refresh identity to reflect the new endpoint.
      await fetchIdentity();
      await fetchDuckdnsStatus();
    } finally {
      setConnectivityChecking(false);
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

    if (!window.confirm('Disconnect Duck DNS? You\'ll need to re-enter your hostname and token to set it up again.')) {
      return;
    }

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

  useEffect(() => {
    fetchIdentity();
    fetchPeers();
    fetchDuckdnsStatus();
    fetchConnectivity();
    fetchNotification();
    fetchWebhook();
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

      <section>
        <h3>Connectivity</h3>
        <p>
          <small>
            Background check (every 5 min) detects your public IP, refreshes Duck DNS if configured,
            and auto-updates your stored Public Endpoint + notifies trusted peers if the IP changed.
          </small>
        </p>
        <button onClick={handleConnectivityCheck} disabled={connectivityChecking}>
          {connectivityChecking ? 'Checking…' : 'Check now'}
        </button>
        {connectivity && (
          <dl>
            <dt>Last checked</dt>
            <dd>
              {connectivity.lastCheckedAt
                ? new Date(connectivity.lastCheckedAt).toLocaleString()
                : 'never'}
            </dd>
            <dt>Detected public IP</dt>
            <dd>
              {connectivity.lastDetectedIp ? (
                <code>{connectivity.lastDetectedIp}</code>
              ) : (
                <em>not detected yet</em>
              )}
            </dd>
            <dt>Duck DNS</dt>
            <dd>
              {connectivity.duckdns ? (
                <>
                  <code>{connectivity.duckdns.hostname}.duckdns.org</code>{' '}
                  {connectivity.duckdns.lastError ? (
                    <small>(last error: {connectivity.duckdns.lastError})</small>
                  ) : connectivity.duckdns.lastSuccessAt ? (
                    <small>(updated {new Date(connectivity.duckdns.lastSuccessAt).toLocaleString()})</small>
                  ) : (
                    <small>(no successful update yet)</small>
                  )}
                </>
              ) : (
                <em>not configured</em>
              )}
            </dd>
          </dl>
        )}
      </section>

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
              to claim a name and get your token. To get notified when your address changes
              (e.g. Duck DNS stops working and the node falls back to your raw IP), see the{' '}
              <a href="#webhook-url">webhook setting below</a>.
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
            <button onClick={handleClearDuckdns} disabled={duckdnsBusy}>
              Disconnect Duck DNS
            </button>
          )}{' '}
          <small>(use the Connectivity → Check now button above to force a refresh)</small>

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
        <h3>Notify another system when your address changes</h3>
        <p>
          <small>
            Optional. Whenever the address peers reach you at changes, your node sends a
            small JSON message to a URL you choose. Useful for keeping other systems in sync —
            e.g. updating a DNS record at another provider, posting to a status page, or
            triggering a script.
          </small>
        </p>
        <p>
          <small>
            Triggered when: your public IP changes (most common on home internet), your
            Duck DNS hostname stops working and the node falls back to the raw IP, or your
            Duck DNS hostname starts working again after a hiccup.
          </small>
        </p>

        {webhook?.url ? (
          <dl>
            <dt>Sending to</dt>
            <dd><code>{webhook.url}</code></dd>
            <dt>Last sent</dt>
            <dd>
              {webhook.lastFiredAt
                ? new Date(webhook.lastFiredAt).toLocaleString()
                : 'never'}
            </dd>
            {webhook.lastAddress && (
              <>
                <dt>Last reported address</dt>
                <dd>
                  <code>{webhook.lastAddress}</code>{' '}
                  <small>({webhook.lastKind === 'duckdns' ? 'Duck DNS hostname' : 'public IP'})</small>
                </dd>
              </>
            )}
            {webhook.lastError && (
              <>
                <dt>Last error</dt>
                <dd><code>{webhook.lastError}</code></dd>
              </>
            )}
          </dl>
        ) : (
          <p><small><em>Not configured.</em></small></p>
        )}

        <label htmlFor="webhook-url">URL</label>
        <input
          id="webhook-url"
          type="url"
          value={webhookUrlInput}
          onChange={(e) => setWebhookUrlInput(e.target.value)}
          placeholder="https://example.com/idk-net/address"
        />
        <button
          onClick={handleSaveWebhook}
          disabled={webhookBusy || !webhookUrlInput.trim()}
        >
          {webhookBusy ? 'Saving…' : 'Save webhook'}
        </button>
        {webhook?.url && (
          <>
            {' '}
            <button onClick={handleTestWebhook} disabled={webhookBusy}>
              Send test webhook
            </button>{' '}
            <button onClick={handleClearWebhook} disabled={webhookBusy}>
              Disconnect
            </button>
          </>
        )}
        {webhookError && (
          <p role="alert">
            <small>{webhookError}</small>
          </p>
        )}
        <p aria-live="polite">
          {webhookStatus && <small>{webhookStatus}</small>}
        </p>
        <details>
          <summary>Message shape</summary>
          <pre>{`POST <your URL>
Content-Type: application/json
User-Agent: idk-net/<version>

{
  "v": 1,
  "address": "203.0.113.42",
  "kind": "ip",
  "changed_at": "2026-05-28T12:00:00.000Z",
  "previous": { "address": "mynode.duckdns.org", "kind": "duckdns" }
}`}</pre>
          <p>
            <small>
              <code>kind</code> is <code>"ip"</code> or <code>"duckdns"</code>. The first
              real fire and any test fire omit <code>previous</code>. Test fires include
              <code> "test": true</code> so receivers can ignore them.
            </small>
          </p>
        </details>
      </section>

      <section>
        <h3>Email Notifications</h3>
        <p>
          <small>
            Optional. When configured, your node will email you when significant events happen —
            currently: when your public IP changes and the node auto-broadcasts a new endpoint to peers.
          </small>
        </p>
        <p>
          <small>
            Accepts standard SMTP config from any provider. If you use Gmail, see{' '}
            <a
              href="https://support.google.com/mail/answer/7126229"
              target="_blank"
              rel="noopener noreferrer"
            >
              Google's SMTP settings
            </a>{' '}
            (host: <code>smtp.gmail.com</code>, port <code>587</code> with TLS) and generate an{' '}
            <a
              href="https://support.google.com/accounts/answer/185833"
              target="_blank"
              rel="noopener noreferrer"
            >
              app password
            </a>{' '}
            — Gmail rejects regular passwords for SMTP when 2-step verification is on. For other
            providers, look up their SMTP / outgoing-mail server settings in their help docs.
          </small>
        </p>

        {notification && (
          <dl>
            <dt>Sending as</dt>
            <dd>
              <code>{notification.smtpFrom}</code> via{' '}
              <code>{notification.smtpHost}:{notification.smtpPort}</code>
              {notification.smtpSecure ? ' (TLS)' : ' (no TLS)'}
            </dd>
            <dt>Notifying</dt>
            <dd><code>{notification.notifyEmailTo}</code></dd>
            <dt>Last sent</dt>
            <dd>
              {notification.lastSentAt
                ? new Date(notification.lastSentAt).toLocaleString()
                : 'never'}
            </dd>
            {notification.lastSendError && (
              <>
                <dt>Last error</dt>
                <dd><code>{notification.lastSendError}</code></dd>
              </>
            )}
          </dl>
        )}

        <label htmlFor="smtp-host">SMTP host</label>
        <input
          id="smtp-host"
          value={smtpHost}
          onChange={(e) => setSmtpHost(e.target.value)}
          placeholder="smtp.example.com"
        />
        <br />
        <label htmlFor="smtp-port">Port</label>
        <input
          id="smtp-port"
          value={smtpPort}
          onChange={(e) => setSmtpPort(e.target.value)}
          placeholder="587"
        />{' '}
        <label htmlFor="smtp-secure">
          <input
            id="smtp-secure"
            type="checkbox"
            checked={smtpSecure}
            onChange={(e) => setSmtpSecure(e.target.checked)}
          />{' '}
          Use TLS
        </label>
        <br />
        <label htmlFor="smtp-username">Username</label>
        <input
          id="smtp-username"
          value={smtpUsername}
          onChange={(e) => setSmtpUsername(e.target.value)}
          placeholder="me@example.com"
        />
        <br />
        <label htmlFor="smtp-password">Password</label>
        <input
          id="smtp-password"
          type="password"
          value={smtpPassword}
          onChange={(e) => setSmtpPassword(e.target.value)}
          placeholder={notification ? 'Enter to change' : 'SMTP password or API token'}
          autoComplete="off"
        />
        <br />
        <label htmlFor="smtp-from">From address</label>
        <input
          id="smtp-from"
          value={smtpFrom}
          onChange={(e) => setSmtpFrom(e.target.value)}
          placeholder="me@example.com"
        />
        <br />
        <label htmlFor="notify-email-to">Notify email to</label>
        <input
          id="notify-email-to"
          value={notifyEmailTo}
          onChange={(e) => setNotifyEmailTo(e.target.value)}
          placeholder="admin@example.com"
        />
        <br />
        <button
          onClick={handleSaveNotification}
          disabled={
            notificationBusy ||
            !smtpHost.trim() ||
            !smtpUsername.trim() ||
            !smtpFrom.trim() ||
            !notifyEmailTo.trim() ||
            (!notification && smtpPassword.length === 0)
          }
        >
          {notificationBusy ? 'Saving…' : 'Save Notifications'}
        </button>
        {notification && (
          <>
            {' '}
            <button onClick={handleTestNotification} disabled={notificationBusy}>
              Send test email
            </button>{' '}
            <button onClick={handleClearNotification} disabled={notificationBusy}>
              Disconnect
            </button>
          </>
        )}
        {notificationStatus && (
          <p>
            <small>{notificationStatus}</small>
          </p>
        )}
      </section>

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
