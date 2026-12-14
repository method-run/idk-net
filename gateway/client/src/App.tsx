import { Outlet, Link, useNavigate, useLocation } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useAppContext } from './context.tsx';
import { DeviceView } from './pages/DeviceView.tsx';
import { checkInCa } from './lib/ca-check-in.ts';
import { getDeviceKey } from './lib/device-key.ts';

// Pages a logged-out visitor is allowed to land on directly.
const PUBLIC_PATHS = new Set(['/', '/login', '/setup', '/enroll']);

export function App() {
  const { auth, authError, identity, checkAuth, deviceKey } = useAppContext();
  const navigate = useNavigate();
  const location = useLocation();
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!auth) return;

    if (!auth.setup) {
      navigate({ to: '/setup' });
      return;
    }

    // A trusted device, one that holds a key, is not sent to the password login.
    // It gets the road screen instead, rendered below.
    if (!auth.loggedIn && !deviceKey && !PUBLIC_PATHS.has(location.pathname)) {
      navigate({ to: '/login' });
    }
  }, [auth, deviceKey, navigate, location.pathname]);

  // Once per start, a device runs the CA test at its own address, for the CA panel's list
  // of who has the new CA during the overlap. It reads the key itself: deviceKey above is
  // null while you are signed in with your password, and the test must run then too.
  const checkedIn = useRef(false);

  useEffect(() => {
    if (checkedIn.current) return;

    checkedIn.current = true;
    void (async () => {
      const key = await getDeviceKey().catch(() => null);
      if (key) await checkInCa(key);
    })();
  }, []);

  // On the road: this install holds a device key and has no password session.
  // Show the road screen instead of the dashboard or a password prompt. This comes
  // before the error screen: away from home, the install address is out of reach,
  // but the road screen talks to the gateway URL and can still work.
  if (deviceKey && !auth?.loggedIn) {
    return (
      <DeviceView
        keyPair={deviceKey}
        nodeNickname={identity?.nickname ?? 'Your node'}
        defaultGatewayUrl={identity?.endpoint ?? window.location.origin}
      />
    );
  }

  if (authError && !auth) {
    async function retry() {
      setRetrying(true);

      try {
        await checkAuth();
      } finally {
        setRetrying(false);
      }
    }

    return (
      <main>
        <p role="alert">Couldn't reach your node. It may still be starting up.</p>
        <button
          onClick={() => {
            void retry();
          }}
          disabled={retrying}
          aria-busy={retrying}
        >
          {retrying ? 'Retrying…' : 'Retry'}
        </button>
      </main>
    );
  }

  if (!auth) {
    return (
      <main>
        <p>Loading…</p>
      </main>
    );
  }

  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    await checkAuth();
    navigate({ to: '/' });
  }

  return (
    <>
      <header>
        <h1>{identity?.nickname ?? 'Loading…'}</h1>
        <nav>
          <ul>
            <li>
              <Link to="/">Home</Link>
            </li>
            {auth.loggedIn && (
              <>
                <li>
                  <Link to="/services">Services</Link>
                </li>
                <li>
                  <Link to="/peers">Peers</Link>
                </li>
                <li>
                  <Link to="/settings">Settings</Link>
                </li>
              </>
            )}
            <li>
              {auth.loggedIn ? <button onClick={handleLogout}>Sign out</button> : <Link to="/login">Sign in</Link>}
            </li>
          </ul>
        </nav>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
