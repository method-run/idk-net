import { useState } from 'react';
import { createDeviceKey, exportPublicJwk, clearDeviceKey } from '../lib/device-key.ts';
import { setGatewayUrl } from '../lib/gateway-url.ts';

/**
 * The enroll screen for a new phone, at /enroll. The phone enters the code you made,
 * makes its non-extractable key, and posts both to /identity/enroll. On success it
 * points itself at the node's public address and reloads into the road screen. On
 * failure it forgets the key it just made, so no stray key is left behind.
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

    const keyPair = await createDeviceKey();

    try {
      const publicKeyJwk = await exportPublicJwk(keyPair);
      const res = await fetch('/identity/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), nickname: nickname.trim(), publicKeyJwk }),
      });

      if (!res.ok) {
        await clearDeviceKey(); // do not keep a key the node never accepted
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Enrollment failed.');
        setBusy(false);
        return;
      }

      // Point this device at the node's public address, then reload into the road screen.
      try {
        const identity = (await (await fetch('/identity')).json()) as { contactCard?: { endpoints?: string[] } };
        const endpoint = identity.contactCard?.endpoints?.[0];

        if (endpoint) await setGatewayUrl(endpoint);
      } catch {
        // If this fetch fails, the road screen's default gateway URL covers it.
      }

      window.location.assign('/admin/');
    } catch {
      await clearDeviceKey();
      setError('Enrollment failed.');
      setBusy(false);
    }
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
