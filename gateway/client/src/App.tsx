import { Outlet, Link, useNavigate, useLocation } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useAppContext } from './context.tsx';
import { DeviceView } from './pages/DeviceView.tsx';
import { checkInCa } from './lib/ca-check-in.ts';
import { getDeviceKey } from './lib/device-key.ts';
import { goToTrustPage, trustPageUrl } from './lib/road-only.ts';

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
  const { auth, authError, identity, checkAuth, deviceKey, roadOnly } = useAppContext();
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
    // On the public apps door, the app's own address is not the admin door, so there is no CA test.
    if (checkedIn.current || roadOnly) return;

    checkedIn.current = true;
    void (async () => {
      const key = await getDeviceKey().catch(() => null);
      if (key) await checkInCa(key);
    })();
  }, [roadOnly]);

  // On the public apps door, the app is only the road screen. A device with no key goes to
  // the trust page, which sends it back here.
  useEffect(() => {
    if (roadOnly && deviceKey === null) goToTrustPage();
  }, [roadOnly, deviceKey]);

  if (roadOnly) {
    if (!deviceKey) {
      return (
        <main>
          {deviceKey === null ? (
            <p>
              This device is not trusted yet. <a href={trustPageUrl()}>Trust this device</a>.
            </p>
          ) : (
            <p>Loading…</p>
          )}
        </main>
      );
    }

    return (
      <DeviceView keyPair={deviceKey} nodeNickname="Your node" defaultGatewayUrl={window.location.origin} roadOnly />
    );
  }

  // The road screen comes before the error screen: away from home, the install
  // address is out of reach, but the road screen talks to the gateway URL and can still work.
  if (deviceKey && onRoad) {
    return (
      <>
        {atHome && (
          <aside>
            <p>
              You are on your home network.{' '}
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
        <div role="alert">
          <h1>Can not reach your node</h1>
          <p>It may still be starting up. Wait a minute, then choose Retry.</p>
        </div>
        <button
          type="button"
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
        {/* The node's name says whose dashboard this is. Each page has its own h1. */}
        <p>
          <strong>{identity?.nickname ?? 'Loading…'}</strong>
        </p>
        {/* Before setup there is no page to go to, and no password to sign in with. */}
        {auth.setup && (
          <nav aria-label="Main">
            <ul>
              <li>
                {/* Without "exact", Home is the current page on every page. */}
                <Link to="/" activeOptions={{ exact: true }}>
                  Home
                </Link>
              </li>
              {auth.loggedIn && (
                <>
                  <li>
                    <Link to="/friends">Friends</Link>
                  </li>
                  <li>
                    {/* On a page below Services, the breadcrumb marks the page. This link marks only the part. */}
                    <Link
                      to="/services"
                      activeOptions={{ exact: true }}
                      aria-current={location.pathname.startsWith('/services/') ? 'true' : undefined}
                    >
                      Services
                    </Link>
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
                {auth.loggedIn ? (
                  <button type="button" onClick={handleLogout}>
                    Sign out
                  </button>
                ) : (
                  <Link to="/login">Sign in</Link>
                )}
              </li>
            </ul>
          </nav>
        )}
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
