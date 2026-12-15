import { useState, useEffect } from 'react';
import { useTitle } from '../hooks/useTitle.ts';
import { useAppContext } from '../context.tsx';
import { setGatewayUrl } from '../lib/gateway-url.ts';
import { TrustedDevices } from './TrustedDevices.tsx';
import { CaPanel } from './CaPanel.tsx';
import {
  TrustModeSection,
  LeaveEasyWarning,
  AdminNameLink,
  canOpen,
  onTheRoadNotice,
  type TrustStatus,
} from './TrustMode.tsx';

interface Identity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: { endpoints: string[] };
}

interface DuckdnsStatus {
  hostname: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  admin: { hostname: string; ip: string | null; lastSuccessAt: string | null; lastError: string | null } | null;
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

const STUN_TIMEOUT_MS = 5000;
const PRIVATE_IPV4_PATTERN =
  /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

async function detectPublicIpViaStun(): Promise<string> {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  pc.createDataChannel('');
  await pc.setLocalDescription(await pc.createOffer());

  return new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => {
      pc.close();
      reject(new Error('STUN timed out'));
    }, STUN_TIMEOUT_MS);
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;

      const m = e.candidate.candidate.match(/(?:\d{1,3}\.){3}\d{1,3}/);

      if (m && !PRIVATE_IPV4_PATTERN.test(m[0])) {
        clearTimeout(t);
        pc.close();
        resolve(m[0]);
      }
    };
  });
}

function parseNodeUrl(url: string | null): { host: string; port: string } {
  if (!url) return { host: '', port: '8443' };

  try {
    const u = new URL(url);
    return { host: u.hostname, port: u.port || (u.protocol === 'https:' ? '443' : '80') };
  } catch {
    return { host: '', port: '8443' };
  }
}

// How often Settings checks for the first certificate after you choose the easy way.
const CERT_POLL_MS = 10_000;

// Whether the Duck DNS name follows your public IP, or why the last update failed.
function PublicNameStatus({ status }: { status: DuckdnsStatus }) {
  const name = `${status.hostname}.duckdns.org`;

  if (status.lastError) {
    return (
      <p role="alert">
        <small>
          {name}: {status.lastError}
        </small>
      </p>
    );
  }

  return (
    <p>
      <small>
        {status.lastSuccessAt
          ? `${name} points at your public IP. Last update: ${new Date(status.lastSuccessAt).toLocaleString()}.`
          : `${name} gets your public IP at the next check.`}
      </small>
    </p>
  );
}

// Where the admin name points now, or why the last update failed.
function AdminNameStatus({ admin }: { admin: NonNullable<DuckdnsStatus['admin']> }) {
  if (admin.lastError) {
    return (
      <p role="alert">
        <small>
          {admin.hostname}.duckdns.org: {admin.lastError}
        </small>
      </p>
    );
  }

  return (
    <p>
      <small>
        {admin.ip
          ? `${admin.hostname}.duckdns.org points at ${admin.ip}.`
          : `${admin.hostname}.duckdns.org gets your LAN address at the next check.`}{' '}
        Open it: <AdminNameLink adminName={admin.hostname} />
      </small>
    </p>
  );
}

export function Settings() {
  const { refreshIdentity } = useAppContext();
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [error, setError] = useState('');
  // Shown next to Save host, so the reason is in view where you clicked.
  const [hostError, setHostError] = useState('');
  // A save gave the node a new certificate, and this browser no longer accepts it.
  const [newCertificate, setNewCertificate] = useState(false);

  // Name
  const [nickname, setNickname] = useState('');

  // Host
  const [mode, setMode] = useState<'duckdns' | 'static'>('static');
  const [duckdnsHostname, setDuckdnsHostname] = useState('');
  const [duckdnsAdminHostname, setDuckdnsAdminHostname] = useState('');
  const [duckdnsToken, setDuckdnsToken] = useState('');
  const [duckdnsStatus, setDuckdnsStatus] = useState<DuckdnsStatus | null>(null);
  const [staticIp, setStaticIp] = useState('');
  const [port, setPort] = useState('8443');
  const [detecting, setDetecting] = useState(false);
  const [letsEncrypt, setLetsEncrypt] = useState<TrustStatus | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  // Recovery — webhook
  const [webhook, setWebhook] = useState<WebhookState | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');

  // Recovery — email
  const [notification, setNotification] = useState<NotificationConfig | null>(null);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUsername, setSmtpUsername] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [notifyEmailTo, setNotifyEmailTo] = useState('');

  // Change password
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  useTitle('Settings');

  useEffect(() => {
    fetch('/identity')
      .then((r) => r.json())
      .then((data: Identity) => {
        setIdentity(data);
        setNickname(data.nickname);
        const parsed = parseNodeUrl(data.contactCard.endpoints[0] ?? data.nodeUrl);
        setStaticIp(parsed.host);
        setPort(parsed.port);
      });
    fetch('/identity/duckdns')
      .then((r) => r.json())
      .then((s: DuckdnsStatus | null) => {
        if (s) {
          setDuckdnsStatus(s);
          setDuckdnsHostname(s.hostname);
          setDuckdnsAdminHostname(s.admin?.hostname ?? '');
          setMode('duckdns');
        }
      });
    loadTrustStatus();
    fetch('/identity/webhook')
      .then((r) => r.json())
      .then((s: WebhookState) => {
        setWebhook(s);

        if (s.url) setWebhookUrl(s.url);
      });
    fetch('/identity/notifications')
      .then((r) => r.json())
      .then((c: NotificationConfig | null) => {
        if (c) {
          setNotification(c);
          setSmtpHost(c.smtpHost);
          setSmtpPort(String(c.smtpPort));
          setSmtpSecure(c.smtpSecure);
          setSmtpUsername(c.smtpUsername);
          setSmtpFrom(c.smtpFrom);
          setNotifyEmailTo(c.notifyEmailTo);
        }
      });
  }, []);

  // While the easy way waits for a certificate, or for one that covers the admin name,
  // check again every few seconds.
  const adminName = duckdnsStatus?.admin?.hostname ?? null;
  const waitingForCert =
    letsEncrypt?.trustMode === 'easy' &&
    (!letsEncrypt.hasCert || (adminName !== null && !letsEncrypt.names.includes(`${adminName}.duckdns.org`)));

  useEffect(() => {
    if (!waitingForCert) return;

    const timer = setInterval(loadTrustStatus, CERT_POLL_MS);
    return () => clearInterval(timer);
  }, [waitingForCert]);

  function loadTrustStatus() {
    fetch('/identity/letsencrypt')
      .then((r) => r.json())
      .then((s: TrustStatus) => setLetsEncrypt(s));
  }

  // Live host preview
  const previewHost = mode === 'duckdns' && duckdnsHostname ? `${duckdnsHostname}.duckdns.org` : staticIp;
  const previewUrl = previewHost ? `https://${previewHost}:${port}` : '';

  async function handleSaveNickname() {
    setError('');
    const res = await fetch('/identity/nickname', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
    });

    if (!res.ok) {
      setError('Failed to save nickname');
      return;
    }

    await refreshIdentity();
  }

  async function handleDetect() {
    setDetecting(true);

    try {
      setStaticIp(await detectPublicIpViaStun());
    } catch {
      setError('IP detection failed');
    } finally {
      setDetecting(false);
    }
  }

  async function handleSaveHost() {
    setHostError('');

    if (mode === 'duckdns') {
      // With Duck DNS set up, an empty token keeps the stored one.
      if (!duckdnsHostname.trim() || (!duckdnsStatus && !duckdnsToken.trim())) {
        setHostError('Duck DNS hostname and token required');
        return;
      }

      const res = await fetch('/identity/duckdns', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostname: duckdnsHostname.trim(),
          adminHostname: duckdnsAdminHostname.trim() || null,
          token: duckdnsToken.trim() || undefined,
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setHostError(body?.error ?? 'Failed to save Duck DNS');
        return;
      }

      setDuckdnsToken('');
      setDuckdnsStatus(await res.json());
    }

    if (mode === 'static' && previewUrl) {
      const res = await fetch('/identity/node-url', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeUrl: previewUrl }),
      });

      if (!res.ok) {
        setHostError('Failed to save host');
        return;
      }
    }

    await afterAddressChange();
  }

  // A saved address can give the node a new certificate. A browser that clicked past the
  // warning accepted only the old one, so its next call fails. Check, and say how to get back.
  async function afterAddressChange() {
    try {
      await rememberHomeAddress();
    } catch {
      // The check below tells why.
    }

    if (!(await canOpen(window.location.origin))) setNewCertificate(true);
  }

  // Copy the node's public address into this browser's home address, so a trusted
  // device that leaves home finds the node at the new address. The copy never flows
  // back: a device away from home changes only its own copy.
  async function rememberHomeAddress() {
    const fresh = (await fetch('/identity').then((r) => r.json())) as Identity;
    setIdentity(fresh);
    const endpoint = fresh.contactCard.endpoints[0];

    if (endpoint) await setGatewayUrl(endpoint);
  }

  // In the easy way, disconnecting also leaves it, so the same warning as for private comes first.
  async function handleDisconnectDuckdns() {
    if (letsEncrypt?.trustMode === 'easy') {
      setConfirmingDisconnect(true);
      return;
    }

    const onTheRoad = letsEncrypt?.devicesOnDuckdns?.length
      ? `\n\n${onTheRoadNotice(letsEncrypt.devicesOnDuckdns)}`
      : '';

    if (
      !window.confirm(
        `Disconnect Duck DNS? You'll need to re-enter your hostname and token to set it up again.${onTheRoad}`,
      )
    )
      return;

    await disconnectDuckdns();
  }

  async function disconnectDuckdns() {
    await fetch('/identity/duckdns', { method: 'DELETE' });
    setConfirmingDisconnect(false);
    setDuckdnsStatus(null);
    setDuckdnsHostname('');
    setDuckdnsAdminHostname('');
    setMode('static');
    loadTrustStatus();
    await afterAddressChange();
  }

  async function handleSaveWebhook() {
    setError('');
    const res = await fetch('/identity/webhook', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl.trim() }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to save webhook');
      return;
    }

    setWebhook(await res.json());
  }

  async function handleTestWebhook() {
    const res = await fetch('/identity/webhook/test', { method: 'POST' });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) setError(data.error || 'Test fire failed');
    else setWebhook(data);
  }

  async function handleDisconnectWebhook() {
    if (!window.confirm("Disconnect this webhook? You'll need to re-enter the URL to use it again.")) return;

    await fetch('/identity/webhook', { method: 'DELETE' });
    setWebhook(null);
    setWebhookUrl('');
  }

  async function handleSaveEmail() {
    setError('');
    const payload: Record<string, unknown> = {
      smtpHost: smtpHost.trim(),
      smtpPort: parseInt(smtpPort, 10),
      smtpSecure,
      smtpUsername: smtpUsername.trim(),
      smtpFrom: smtpFrom.trim(),
      notifyEmailTo: notifyEmailTo.trim(),
    };

    if (smtpPassword) payload.smtpPassword = smtpPassword;

    const res = await fetch('/identity/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to save email');
      return;
    }

    setSmtpPassword('');
    setNotification(await res.json());
  }

  async function handleTestEmail() {
    const res = await fetch('/identity/notifications/test', { method: 'POST' });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Test email failed');
    }
  }

  async function handleDisconnectEmail() {
    if (
      !window.confirm(
        "Disconnect email notifications? You'll need to re-enter your SMTP credentials to set it up again.",
      )
    )
      return;

    await fetch('/identity/notifications', { method: 'DELETE' });
    setNotification(null);
    setSmtpHost('');
    setSmtpPort('587');
    setSmtpSecure(true);
    setSmtpUsername('');
    setSmtpFrom('');
    setNotifyEmailTo('');
  }

  async function handleChangePassword() {
    setError('');

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (!window.confirm("Change your password? You'll need the new password to log back in.")) return;

    const res = await fetch('/auth/password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: newPassword }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to change password');
      return;
    }

    setNewPassword('');
    setConfirmPassword('');
  }

  if (!identity) return <p>Loading…</p>;

  return (
    <>
      <h2>Settings</h2>

      {error && <p>{error}</p>}

      <section>
        <h3>Name</h3>
        <label htmlFor="nickname">Node name</label>
        <input id="nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} />
        <button onClick={handleSaveNickname}>Save name</button>
      </section>

      <TrustedDevices />

      <section>
        <h3>Host</h3>
        <p>
          Where friends and your trusted devices reach your node. Saving it also updates this device&apos;s home
          address, for when you take it away from home.
        </p>

        <fieldset>
          <legend>Address</legend>
          <label>
            <input type="radio" name="addr-mode" checked={mode === 'duckdns'} onChange={() => setMode('duckdns')} />
            Duck DNS
          </label>
          <label>
            <input type="radio" name="addr-mode" checked={mode === 'static'} onChange={() => setMode('static')} />
            Static IP
          </label>
        </fieldset>

        {mode === 'duckdns' && (
          <>
            <p>
              <small>
                On{' '}
                <a href="https://www.duckdns.org/" target="_blank" rel="noopener noreferrer">
                  duckdns.org
                </a>
                , sign in and add a name for your node, such as alice. For the easy way, add a second name, such as
                alice-admin. Copy your token from the top of that page.
              </small>
            </p>
            <label htmlFor="dd-host">Duck DNS hostname</label>
            <input id="dd-host" value={duckdnsHostname} onChange={(e) => setDuckdnsHostname(e.target.value)} />{' '}
            <small>.duckdns.org</small>
            {duckdnsStatus && <PublicNameStatus status={duckdnsStatus} />}
            <br />
            <label htmlFor="dd-admin">Admin name (optional)</label>
            <input
              id="dd-admin"
              value={duckdnsAdminHostname}
              onChange={(e) => setDuckdnsAdminHostname(e.target.value)}
            />{' '}
            <small>.duckdns.org</small>
            <p>
              <small>
                A second Duck DNS name, with the same token. Your node keeps it at its LAN address. Use it to open this
                admin page at home. It works only in the easy way, where one certificate covers both names.
              </small>
            </p>
            {duckdnsStatus?.admin && <AdminNameStatus admin={duckdnsStatus.admin} />}
            <label htmlFor="dd-token">Duck DNS token</label>
            <input
              id="dd-token"
              type="password"
              value={duckdnsToken}
              onChange={(e) => setDuckdnsToken(e.target.value)}
              placeholder={duckdnsStatus ? 'Enter to change' : 'paste your token'}
              autoComplete="off"
            />
            {duckdnsStatus && !confirmingDisconnect && (
              <p>
                <button onClick={handleDisconnectDuckdns}>Disconnect Duck DNS</button>
              </p>
            )}
            {confirmingDisconnect && (
              <LeaveEasyWarning
                lanIp={letsEncrypt?.lanIp ?? null}
                devicesWithoutCa={letsEncrypt?.devicesWithoutCa}
                devicesOnDuckdns={letsEncrypt?.devicesOnDuckdns}
                confirmLabel="Disconnect Duck DNS"
                onConfirm={disconnectDuckdns}
                onCancel={() => setConfirmingDisconnect(false)}
              />
            )}
          </>
        )}

        {mode === 'static' && (
          <>
            <label htmlFor="static-ip">Public IP</label>
            <input id="static-ip" value={staticIp} onChange={(e) => setStaticIp(e.target.value)} />{' '}
            <button onClick={handleDetect} disabled={detecting}>
              {detecting ? 'Detecting…' : 'Detect'}
            </button>
          </>
        )}

        <br />
        <label htmlFor="port">Port</label>
        <input id="port" type="number" value={port} onChange={(e) => setPort(e.target.value)} min={1} max={65535} />

        <p>
          <label htmlFor="host-preview">Peers reach you at</label>{' '}
          <output id="host-preview">{previewUrl || '—'}</output>
        </p>

        <button onClick={handleSaveHost}>Save host</button>
        {hostError && <p role="alert">{hostError}</p>}
        <p>
          <small>
            Saving can give your node a new certificate. If this browser warned you about your node, reload the page
            after you save, and accept the warning again.
          </small>
        </p>
        {newCertificate && (
          <div role="alert">
            <p>Your node has a new certificate. Reload this page, and accept the browser&apos;s warning again.</p>
            <button onClick={() => window.location.reload()}>Reload</button>
          </div>
        )}
      </section>

      {letsEncrypt && (
        <TrustModeSection
          status={letsEncrypt}
          hasDuckdns={!!duckdnsStatus}
          adminName={adminName}
          onSaved={loadTrustStatus}
        />
      )}

      <CaPanel />

      <section>
        <h3>Recovery</h3>
        <p>Channels that tell you when your node has connectivity changes.</p>

        <section>
          <h4>Webhook</h4>
          <label htmlFor="webhook-url">URL</label>
          <input id="webhook-url" type="url" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
          <button onClick={handleSaveWebhook} disabled={!webhookUrl.trim()}>
            Save webhook
          </button>
          {webhook?.url && (
            <>
              {' '}
              <button onClick={handleTestWebhook}>Send test</button>{' '}
              <button onClick={handleDisconnectWebhook}>Disconnect</button>
            </>
          )}
          {webhook?.lastFiredAt && (
            <p>
              <small>Last fired: {new Date(webhook.lastFiredAt).toLocaleString()}</small>
            </p>
          )}
          {webhook?.lastError && (
            <p>
              <small>Last error: {webhook.lastError}</small>
            </p>
          )}
        </section>

        <section>
          <h4>Email</h4>
          <label htmlFor="smtp-host">SMTP host</label>
          <input id="smtp-host" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
          <br />
          <label htmlFor="smtp-port">Port</label>
          <input id="smtp-port" type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
          <br />
          <label>
            <input type="checkbox" checked={smtpSecure} onChange={(e) => setSmtpSecure(e.target.checked)} />
            Use TLS
          </label>
          <br />
          <label htmlFor="smtp-user">Username</label>
          <input id="smtp-user" value={smtpUsername} onChange={(e) => setSmtpUsername(e.target.value)} />
          <br />
          <label htmlFor="smtp-pass">Password</label>
          <input
            id="smtp-pass"
            type="password"
            value={smtpPassword}
            onChange={(e) => setSmtpPassword(e.target.value)}
            placeholder={notification ? 'Enter to change' : ''}
            autoComplete="off"
          />
          <br />
          <label htmlFor="smtp-from">From address</label>
          <input id="smtp-from" value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} />
          <br />
          <label htmlFor="notify-to">Send notifications to</label>
          <input id="notify-to" value={notifyEmailTo} onChange={(e) => setNotifyEmailTo(e.target.value)} />
          <br />
          <button onClick={handleSaveEmail}>Save email</button>
          {notification && (
            <>
              {' '}
              <button onClick={handleTestEmail}>Send test</button>{' '}
              <button onClick={handleDisconnectEmail}>Disconnect</button>
            </>
          )}
          {notification?.lastSentAt && (
            <p>
              <small>Last sent: {new Date(notification.lastSentAt).toLocaleString()}</small>
            </p>
          )}
          {notification?.lastSendError && (
            <p>
              <small>Last error: {notification.lastSendError}</small>
            </p>
          )}
        </section>
      </section>

      <section>
        <h3>Change password</h3>
        <label htmlFor="new-pass">New password</label>
        <input
          id="new-pass"
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          minLength={8}
        />
        <br />
        <label htmlFor="confirm-pass">Confirm new password</label>
        <input
          id="confirm-pass"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />
        <br />
        <button onClick={handleChangePassword} disabled={!newPassword || !confirmPassword}>
          Change password
        </button>
      </section>
    </>
  );
}
