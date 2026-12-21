import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useAppContext } from '../context.tsx';
import { useTitle } from '../hooks/useTitle.ts';

export function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const { checkAuth } = useAppContext();
  const navigate = useNavigate();

  useTitle('Sign in');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const response = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      // The node says why: a wrong password, or how long to wait after too
      // many tries. Fall back to the plain message when it says nothing.
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error || 'Invalid password');
      return;
    }

    await checkAuth();
    navigate({ to: '/' });
  }

  return (
    <>
      <h1>Sign in</h1>
      <p>Sign in to your personal internet.</p>
      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <p>
          <button type="submit">Sign in</button>
        </p>
      </form>
      <p>
        New phone or tablet? <Link to="/enroll">Enroll this device</Link> with a code from your node.
      </p>
    </>
  );
}
