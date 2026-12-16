import { Outlet, Link, useNavigate, useLocation } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useAppContext } from './context.tsx';
import { DeviceView } from './pages/DeviceView.tsx';
import { checkInCa } from './lib/ca-check-in.ts';
import { getDeviceKey } from './lib/device-key.ts';

// Pages a logged-out visitor is allowed to land on directly.
const PUBLIC_PATHS = new Set(['/', '/login', '/setup', '/enroll']);

// Where a phone with a device key starts at home: the road screen or the dashboard.
// It keeps your last choice. With none, a password session means the dashboard.
const START_VIEW_KEY = 'idknet-start-view';
type StartView = 'road' | 'dashboard';

function readStartView(): StartView | null {
  try {
    const saved = localStorage.getItem(START_VIEW_KEY);
    return saved === 'road' || saved === 'dashboard' ? saved : null;
  } catch {
    return null;
  }
}

function saveStartView(view: StartView) {
  try {
    localStorage.setItem(START_VIEW_KEY, view);
  } catch {
    // Storage may be off; the choice then lasts until the app closes.
  }
}

export function App() {
  const { auth, authError, identity, checkAuth, deviceKey } = useAppContext();
  const navigate = useNavigate();
  const location = useLocation();
  const [retrying, setRetrying] = useState(false);
  const [startView, setStartView] = useState<StartView | null>(readStartView);

  // The home address answered, so this device is on the home network.
  const atHome = auth !== null;
  const wantsDashboard = (startView ?? (auth?.loggedIn ? 'dashboard' : 'road')) === 'dashboard';
  // A phone with a device key starts on the road screen, before the home address
  // answers. It moves to the dashboard only at home, and only when you want it.
  const onRoad = Boolean(deviceKey) && !(atHome && wantsDashboard);

  function choose(view: StartView) {
    saveStartView(view);
    setStartView(view);
  }

  function openDashboard() {
    choose('dashboard');
    if (!auth?.loggedIn) navigate({ to: '/login' });
  }

  useEffect(() => {
    if (!auth) return;

    if (!auth.setup) {
      navigate({ to: '/setup' });
      return;
    }

    // A trusted device on the road screen is not sent to the password login.
    if (!auth.loggedIn && !onRoad && !PUBLIC_PATHS.has(location.pathname)) {
      navigate({ to: '/login' });
    }
  }, [auth, onRoad, navigate, location.pathname]);

  // Once per start, a device runs the CA test at its own address, for the CA panel's list
  // of who has the new CA during the overlap. It reads the key itself, so it runs once,
  // with or without a password session.
  const checkedIn = useRef(false);

  useEffect(() => {
    if (checkedIn.current) return;

    checkedIn.current = true;
    void (async () => {
      const key = await getDeviceKey().catch(() => null);
      if (key) await checkInCa(key);
    })();
  }, []);

  // The road screen comes before the error screen: away from home, the install
  // address is out of reach, but the road screen talks to the gateway URL and can still work.
  if (deviceKey && onRoad) {
    return (
      <>
        {atHome && (
          <aside>
            <p>
              You&apos;re on your home network.{' '}
              <button type="button" onClick={openDashboard}>
                Open the dashboard
              </button>
            </p>
          </aside>
        )}
        <DeviceView
          keyPair={deviceKey}
          nodeNickname={identity?.nickname ?? 'Your node'}
          defaultGatewayUrl={identity?.endpoint ?? window.location.origin}
        />
      </>
    );
  }

  // The app reads the device key first, which takes moments.
  if (deviceKey === undefined) {
    return (
      <main>
        <p>Loading…</p>
      </main>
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
    // A phone with a device key goes back to the road screen.
    if (deviceKey) choose('road');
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
            {deviceKey && (
              <li>
                <button type="button" onClick={() => choose('road')}>
                  Road screen
                </button>
              </li>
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
