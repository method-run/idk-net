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

  useTitle('Setup');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }

    const res = await fetch('/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, nickname: nickname.trim() }),
    });

    if (!res.ok) {
      setError('Setup failed');
      return;
    }

    await checkAuth();
    navigate({ to: '/settings' });
  }

  return (
    <>
      <h2>Welcome</h2>
      <p>Set up your node.</p>
      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="nickname">Node name</label>
          <input
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            required
          />
        </div>
        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
        </div>
        <div>
          <label htmlFor="confirm">Confirm password</label>
          <input
            id="confirm"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={8}
          />
        </div>
        {error && <p>{error}</p>}
        <button type="submit">Continue</button>
      </form>
    </>
  );
}
