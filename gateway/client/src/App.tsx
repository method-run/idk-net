import { Outlet, Link, useNavigate, useLocation } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useAppContext } from './context.tsx';

// Pages a logged-out visitor is allowed to land on directly.
const PUBLIC_PATHS = new Set(['/', '/login', '/setup']);

export function App() {
  const { auth, authError, identity, checkAuth } = useAppContext();
  const navigate = useNavigate();
  const location = useLocation();
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {

    if (!auth) return;

    if (!auth.setup) {
      navigate({ to: '/setup' });
      return;
    }

    if (!auth.loggedIn && !PUBLIC_PATHS.has(location.pathname)) {
      navigate({ to: '/login' });
    }
  }, [auth, navigate, location.pathname]);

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
        <button onClick={() => { void retry(); }} disabled={retrying} aria-busy={retrying}>
          {retrying ? 'Retrying…' : 'Retry'}
        </button>
      </main>
    );
  }

  if (!auth) {
    return <main><p>Loading…</p></main>;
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
            <li><Link to="/">Home</Link></li>
            {auth.loggedIn && (
              <>
                <li><Link to="/services">Services</Link></li>
                <li><Link to="/peers">Peers</Link></li>
                <li><Link to="/settings">Settings</Link></li>
              </>
            )}
            <li>
              {auth.loggedIn ? (
                <button onClick={handleLogout}>Sign out</button>
              ) : (
                <Link to="/login">Sign in</Link>
              )}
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
