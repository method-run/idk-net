import { useState } from 'react';
import { useTitle } from '../hooks/useTitle.ts';
import { enrollThisDevice } from '../lib/enroll.ts';
import { QrScanner } from './QrScanner.tsx';

// A bare code is short and has no spaces. Anything else must be an enroll link.
const BARE_CODE = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * Read an enrollment code from a scanned QR code: the dashboard's enroll link
 * (`…/admin/enroll?code=…`), or the bare code. Null when it is neither.
 *
 * @complexity O(n) in the text length
 */
function _codeFromScan(text: string): string | null {
  const trimmed = text.trim();

  if (BARE_CODE.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    return url.pathname.endsWith('/enroll') ? url.searchParams.get('code') : null;
  } catch {
    return null;
  }
}

/**
 * The enroll screen for a new phone, at /enroll. You type the code you made, or a
 * QR code fills it in: scanned in this app, or opened from the camera app. The phone
 * then enrolls itself ([enroll.ts](../lib/enroll.ts)), and reloads into the road screen.
 * Scanning in the app matters for an installed app: on some phones, a link from the
 * camera app opens the browser, which keeps a different device key.
 */
export function EnrollDevice() {
  const params = new URLSearchParams(window.location.search);
  const [code, setCode] = useState(params.get('code') ?? '');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);

  useTitle('Enroll this device');

  function handleScan(text: string) {
    setScanning(false);
    const scanned = _codeFromScan(text);

    if (!scanned) {
      setError('That QR code is not an enrollment code.');
      return;
    }

    setError('');
    setCode(scanned);
  }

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
    <>
      <h1>Enroll this device</h1>
      <p>
        Enroll this phone or tablet, so it reaches your node away from home with no password. Do this at home, on your
        home network.
      </p>
      <p>
        You need an enrollment code. To get one, open your node&apos;s dashboard on a device that is signed in. Go to
        Settings, then Trusted devices. Then scan the code&apos;s QR code here, or type the code.
      </p>
      {scanning ? (
        <QrScanner onResult={handleScan} onCancel={() => setScanning(false)} fallback="type the code" />
      ) : (
        <p>
          <button type="button" onClick={() => setScanning(true)}>
            Scan the code
          </button>
        </p>
      )}
      <form onSubmit={enroll}>
        <div>
          <label htmlFor="enroll-code">Enrollment code</label>
          <input id="enroll-code" value={code} onChange={(e) => setCode(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="enroll-nickname">Name for this device</label>
          <input
            id="enroll-nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="my phone"
            required
          />
        </div>
        <p>
          <button type="submit" disabled={busy || !code.trim() || !nickname.trim()}>
            {busy ? 'Enrolling…' : 'Enroll'}
          </button>
        </p>
      </form>

      {error && <p role="alert">{error}</p>}
    </>
  );
}

// Implementation details exposed for unit testing
export const _test = { codeFromScan: _codeFromScan };
