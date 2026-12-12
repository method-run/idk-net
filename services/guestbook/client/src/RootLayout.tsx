import { Outlet } from '@tanstack/react-router';
import { useState, useEffect } from 'react';

interface Identity {
  nickname: string;
}

const API_BASE = import.meta.env.BASE_URL;

export function RootLayout() {
  const [identity, setIdentity] = useState<Identity | null>(null);

  useEffect(() => {
    // The guestbook server reads the name from the gateway, so this works on the road too.
    fetch(`${API_BASE}node`)
      .then((res) => (res.ok ? res.json() : null))
      .then(setIdentity)
      .catch(() => {
        // Identity fetch is best-effort
      });
  }, []);

  useEffect(() => {
    const name = identity?.nickname;
    document.title = name ? `Guestbook — ${name} — IDK-Net` : 'Guestbook — IDK-Net';
  }, [identity]);

  return (
    <div>
      <header>
        <h1>{identity?.nickname ? `${identity.nickname}'s Guestbook` : 'Guestbook'}</h1>
      </header>
      <Outlet />
    </div>
  );
}
