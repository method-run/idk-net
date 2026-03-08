import { Outlet, Link, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useAppContext } from './context.tsx';

export function App() {
  const { auth, identity, checkAuth } = useAppContext();
  const navigate = useNavigate();

  useEffect(() => {
    if (!auth) return;

    if (!auth.setup) {
      navigate({ to: '/setup' });
    } else if (!auth.loggedIn) {
      navigate({ to: '/login' });
    }
  }, [auth, navigate]);

  if (!auth) {
    return <main><p>Loading...</p></main>;
  }

  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    await checkAuth();
  }

  return (
    <div>
      {auth.loggedIn && (
        <header>
          <h1>{identity?.nickname ?? 'IDK-Net'}</h1>
          <nav>
            <Link to="/">Dashboard</Link>
            <Link to="/settings">Settings</Link>
            <a href="/guestbook/">Guestbook</a>
            <button onClick={handleLogout}>Log Out</button>
          </nav>
        </header>
      )}
      <main>
        <Outlet />
      </main>
    </div>
  );
}
