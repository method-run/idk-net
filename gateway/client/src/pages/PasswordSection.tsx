import { useState } from 'react';
import { ANCHOR } from '../lib/anchors.ts';
import { settingsPart } from './settings-parts.ts';

/**
 * The Password part of Settings. The password opens the dashboard. Asks before it changes
 * the password, and shows its error next to its button.
 *
 * @complexity O(1), plus one network round trip for each change
 */
export function PasswordSection() {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');

  async function handleChangePassword() {
    setError('');

    if (newPassword !== confirmPassword) {
      setError('The two passwords are not the same.');
      return;
    }

    if (!window.confirm('Change your password? Then you sign in with the new password.')) return;

    const res = await fetch('/auth/password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: newPassword }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not change the password.');
      return;
    }

    setNewPassword('');
    setConfirmPassword('');
  }

  return (
    <section id={ANCHOR.password}>
      <h2>{settingsPart(ANCHOR.password).title}</h2>
      <p>The password opens this dashboard. The road screen on a trusted device does not need it.</p>
      <div>
        <label htmlFor="new-pass">New password</label>
        <input
          id="new-pass"
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          autoComplete="new-password"
          minLength={8}
        />
      </div>
      <div>
        <label htmlFor="confirm-pass">Confirm new password</label>
        <input
          id="confirm-pass"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          autoComplete="new-password"
        />
      </div>
      <p>
        <button type="button" onClick={handleChangePassword} disabled={!newPassword || !confirmPassword}>
          Change password
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
