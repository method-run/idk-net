import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAppContext } from '../context.tsx';
import { useTitle } from '../hooks/useTitle.ts';

export function Setup() {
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

    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    const response = await fetch('/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      setError('Setup failed');
      return;
    }

    await checkAuth();
    navigate({ to: '/' });
  }

  return (
    <>
      <h1>IDK-Net Setup</h1>
      <p>Create your owner password to get started.</p>
      <form onSubmit={handleSubmit}>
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
          <label htmlFor="confirm">Confirm Password</label>
          <input
            id="confirm"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={8}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <button type="submit">Create Password</button>
      </form>
    </>
  );
}
