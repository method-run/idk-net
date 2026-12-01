import { useState } from 'react';
import { enrollThisDevice } from '../lib/enroll.ts';

/**
 * The enroll screen for a new phone, at /enroll. You type the code you made, or a
 * scanned QR code fills it in, and the phone enrolls itself ([enroll.ts](../lib/enroll.ts)).
 * On success it reloads into the road screen.
 */
export function EnrollDevice() {
  const params = new URLSearchParams(window.location.search);
  const [code, setCode] = useState(params.get('code') ?? '');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function enroll(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);

    const result = await enrollThisDevice(code, nickname);

    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }

    // Reload into the road screen.
    window.location.assign('/admin/');
  }

  return (
    <main>
      <h1>Enroll this device</h1>
      <p>Enter the enrollment code shown in your node&apos;s dashboard at home.</p>
      <form onSubmit={enroll}>
        <label htmlFor="enroll-code">Enrollment code</label>
        <input id="enroll-code" value={code} onChange={(e) => setCode(e.target.value)} required />

        <label htmlFor="enroll-nickname">Name for this device</label>
        <input id="enroll-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="my phone" required />

        <button type="submit" disabled={busy || !code.trim() || !nickname.trim()}>
          {busy ? 'Enrolling…' : 'Enroll'}
        </button>
      </form>

      {error && <p role="alert">{error}</p>}
    </main>
  );
}
