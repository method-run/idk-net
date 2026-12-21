import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAppContext } from '../context.tsx';
import { useTitle } from '../hooks/useTitle.ts';

export function Setup() {
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const { checkAuth } = useAppContext();
  const navigate = useNavigate();

  useTitle('Welcome');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (password !== confirm) {
      setError('The two passwords are not the same.');
      return;
    }

    const res = await fetch('/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, nickname: nickname.trim() }),
    });

    if (!res.ok) {
      setError('Could not set up your node. Try again.');
      return;
    }

    await checkAuth();
    navigate({ to: '/settings' });
  }

  return (
    <>
      <h1>Welcome</h1>
      <p>This is a new idk-net node. Give it a name and a password. Then Settings opens, and you set up the rest.</p>
      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="nickname">Node name</label>
          <input
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            aria-describedby="nickname-help"
            required
          />
          <p id="nickname-help">
            <small>Your friends see this name. You can change it later.</small>
          </p>
        </div>
        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="password-help"
            autoComplete="new-password"
            required
            minLength={8}
          />
          <p id="password-help">
            <small>At least 8 characters. It opens this dashboard, so keep it safe.</small>
          </p>
        </div>
        <div>
          <label htmlFor="confirm">Confirm password</label>
          <input
            id="confirm"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
            minLength={8}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <p>
          <button type="submit">Continue</button>
        </p>
      </form>
      <details>
        <summary>Why did my browser show a warning?</summary>
        <p>
          Your browser does not know your node yet, so it shows a warning. It can warn you again after your node gets a
          new certificate. To stop the warning, go to Settings after this page, and read &quot;How your devices trust
          your node&quot;.
        </p>
      </details>
    </>
  );
}
