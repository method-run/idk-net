import { Outlet } from '@tanstack/react-router';
import { useState, useEffect } from 'react';

interface Identity {
  nickname: string;
  publicKey: string;
}

export function RootLayout() {
  const [identity, setIdentity] = useState<Identity | null>(null);

  useEffect(() => {
    fetch('/identity')
      .then((res) => res.json())
      .then(setIdentity)
      .catch(() => {
        // Identity fetch is best-effort
      });
  }, []);

  useEffect(() => {
    const name = identity?.nickname;
    document.title = name
      ? `Guestbook — ${name} — IDK-Net`
      : 'Guestbook — IDK-Net';
  }, [identity]);

  return (
    <div>
      <header>
        <h1>
          {identity?.nickname ? `${identity.nickname}'s Guestbook` : 'Guestbook'}
        </h1>
      </header>
      <Outlet />
    </div>
  );
}
