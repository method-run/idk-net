import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { CaNotice } from './CaPanel.tsx';
import { MyCode } from './MyCode.tsx';
import { useTitle } from '../hooks/useTitle.ts';
import { useAppContext } from '../context.tsx';

interface Identity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: { endpoints: string[] };
  /** What your QR code shows, and what you send to a friend far away. */
  codeText: string;
}

interface ConnectivityState {
  lastCheckedAt: string | null;
  lastDetectedIp: string | null;
  duckdns: { hostname: string; lastSuccessAt: string | null; lastError: string | null } | null;
}

export function Home() {
  const { auth } = useAppContext();
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [connectivity, setConnectivity] = useState<ConnectivityState | null>(null);
  const [checking, setChecking] = useState(false);

  useTitle('Home');

  useEffect(() => {
    fetch('/identity')
      .then((r) => r.json())
      .then((data: Identity) => setIdentity(data));
  }, []);

  useEffect(() => {
    if (!auth?.loggedIn) return;

    fetch('/identity/connectivity')
      .then((r) => r.json())
      .then(setConnectivity);
  }, [auth?.loggedIn]);

  async function handleCheckNow() {
    setChecking(true);
    const res = await fetch('/identity/connectivity/check', { method: 'POST' });
    setConnectivity(await res.json());
    setChecking(false);
  }

  if (!identity) return <p>Loading…</p>;

  const publicUrl = identity.contactCard.endpoints[0] ?? null;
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
              <dd>{connectivity?.lastCheckedAt ? new Date(connectivity.lastCheckedAt).toLocaleString() : 'never'}</dd>

              {connectivity?.duckdns && (
                <>
                  <dt>Duck DNS</dt>
                  <dd>
                    {connectivity.duckdns.lastError ? (
                      <>
                        Failing: {connectivity.duckdns.lastError} <Link to="/settings">Fix in Settings</Link>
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

      {loggedIn && <CaNotice />}

      {loggedIn && (
        <>
          <MyCode codeText={identity.codeText} />
          <p>
            <Link to="/peers">Add a friend</Link>
          </p>
        </>
      )}
    </>
  );
}
