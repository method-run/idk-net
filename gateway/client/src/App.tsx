import { useState, useEffect } from 'react';
import { Setup } from './pages/Setup.tsx';
import { Login } from './pages/Login.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { Settings } from './pages/Settings.tsx';

type Page = 'loading' | 'setup' | 'login' | 'dashboard' | 'settings';

export function App() {
  const [page, setPage] = useState<Page>('loading');

  async function checkAuthStatus() {
    const response = await fetch('/auth/status');
    const { setup, loggedIn } = await response.json();

    if (!setup) {
      setPage('setup');
    } else if (!loggedIn) {
      setPage('login');
    } else {
      setPage('dashboard');
    }
  }

  useEffect(() => {
    checkAuthStatus();
  }, []);

  if (page === 'loading') {
    return <main><p>Loading...</p></main>;
  }

  if (page === 'setup') {
    return <Setup onSetupComplete={checkAuthStatus} />;
  }

  if (page === 'login') {
    return <Login onLoginSuccess={checkAuthStatus} />;
  }

  if (page === 'settings') {
    return <Settings onBack={() => setPage('dashboard')} onLogout={checkAuthStatus} />;
  }

  return <Dashboard onLogout={checkAuthStatus} onNavigateSettings={() => setPage('settings')} />;
}
