import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import QRCode from 'qrcode';
import { useTitle } from '../hooks/useTitle.ts';
import { useAppContext } from '../context.tsx';

interface ContactCard {
  version: number;
  nickname: string;
  public_key: string;
  hash_domain: string;
  endpoints: string[];
  tls_fingerprint?: string;
}

interface Identity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: ContactCard;
}

interface ConnectivityState {
  lastCheckedAt: string | null;
  lastDetectedIp: string | null;
  duckdns: { hostname: string; lastSuccessAt: string | null; lastError: string | null } | null;
}

interface Peer {
  id: string;
  nickname: string;
  status: string;
}

export function Home() {
  const { auth } = useAppContext();
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [connectivity, setConnectivity] = useState<ConnectivityState | null>(null);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [checking, setChecking] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);

  useTitle('Home');

  useEffect(() => {
    fetch('/identity').then((r) => r.json()).then(async (data: Identity) => {
      setIdentity(data);
      const dataUrl = await QRCode.toDataURL(JSON.stringify(data.contactCard));
      setQrDataUrl(dataUrl);
    });
  }, []);

  useEffect(() => {

    if (!auth?.loggedIn) return;

    fetch('/identity/connectivity').then((r) => r.json()).then(setConnectivity);
    fetch('/peers').then((r) => r.json()).then(setPeers);
  }, [auth?.loggedIn]);

  async function handleCheckNow() {
    setChecking(true);
    const res = await fetch('/identity/connectivity/check', { method: 'POST' });
    setConnectivity(await res.json());
    setChecking(false);
  }

  async function handleCopyCard() {

    if (!identity) return;

    await navigator.clipboard.writeText(JSON.stringify(identity.contactCard, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!identity) return <p>Loading…</p>;

  const publicUrl = identity.contactCard.endpoints[0] ?? null;
  const pendingInbound = peers.filter((p) => p.status === 'pending_inbound');
  const loggedIn = !!auth?.loggedIn;

  return (
    <>
      <h2>Home</h2>

      <section>
        <h3>Connection</h3>
        <dl>
          <dt>Public address</dt>
          <dd>{publicUrl ? <code>{publicUrl}</code> : <em>Not configured</em>}</dd>

          {loggedIn && (
            <>
              <dt>Last checked</dt>
              <dd>
                {connectivity?.lastCheckedAt
                  ? new Date(connectivity.lastCheckedAt).toLocaleString()
                  : 'never'}
              </dd>

              {connectivity?.duckdns && (
                <>
                  <dt>Duck DNS</dt>
                  <dd>
                    {connectivity.duckdns.lastError ? (
                      <>
                        Failing: {connectivity.duckdns.lastError}{' '}
                        <Link to="/settings">Fix in Settings</Link>
                      </>
                    ) : connectivity.duckdns.lastSuccessAt ? (
                      <>Working ({new Date(connectivity.duckdns.lastSuccessAt).toLocaleString()})</>
                    ) : (
                      <em>not updated yet</em>
                    )}
                  </dd>
                </>
              )}
            </>
          )}
        </dl>
        {loggedIn && (
          <button onClick={handleCheckNow} disabled={checking}>
            {checking ? 'Checking…' : 'Check now'}
          </button>
        )}
      </section>

      {loggedIn && (
        <section>
          <h3>Inbound peer requests</h3>
          {pendingInbound.length === 0 ? (
            <p>None.</p>
          ) : (
            <p>
              <Link to="/peers">{pendingInbound.length} pending</Link>
            </p>
          )}
        </section>
      )}

      {loggedIn && (
        <section>
          <h3>Contact card</h3>
          <p>Share this with peers so they can add you.</p>
          {qrDataUrl && <img src={qrDataUrl} alt="Contact card QR code" />}
          <p>
            <button onClick={handleCopyCard}>
              {copied ? 'Copied' : 'Copy as JSON'}
            </button>{' '}
            <button onClick={() => setShowJson((v) => !v)}>
              {showJson ? 'Hide JSON' : 'Show JSON'}
            </button>
          </p>
          {showJson && <pre>{JSON.stringify(identity.contactCard, null, 2)}</pre>}
        </section>
      )}
    </>
  );
}
