import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { enrollThisDevice } from '../lib/enroll.ts';

interface Device {
  id: string;
  nickname: string;
  status: 'active' | 'revoked';
  enrolledAt: string;
  lastSeenAt: string | null;
}

interface IssuedCode {
  code: string;
  expiresAt: string;
}

/**
 * The Trusted devices section in Settings. You make a one-time code, shown as a link and
 * as a QR code that open the enroll page with the code filled in. A new phone redeems it,
 * or "Trust this device" redeems it on the device you are using. The section lists your
 * enrolled devices. Revoke removes a device, because a revoked device can not be trusted
 * again: you enroll it again instead.
 */
export function TrustedDevices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [nickname, setNickname] = useState('');
  const [trusting, setTrusting] = useState(false);
  const [trusted, setTrusted] = useState(false);

  async function load() {
    const res = await fetch('/identity/devices');

    if (res.ok) setDevices(await res.json());
  }

  useEffect(() => {
    void load();
  }, []);

  async function issue() {
    setError('');

    const res = await fetch('/identity/enroll-codes', { method: 'POST' });

    if (!res.ok) {
      setError('Could not issue an enrollment code.');
      return;
    }

    const data = (await res.json()) as IssuedCode;
    setIssued(data);
    setTrusted(false);
    // Scanning the QR code opens the enroll page on this node with the code filled in.
    setQr(await QRCode.toDataURL(enrollUrl(data.code)));
  }

  async function trustThisDevice(e: React.FormEvent) {
    e.preventDefault();

    if (!issued) return;

    setError('');
    setTrusting(true);
    const result = await enrollThisDevice(issued.code, nickname);
    setTrusting(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    // The code is spent, so hide it.
    setIssued(null);
    setNickname('');
    setTrusted(true);
    await load();
  }

  async function remove(id: string) {
    await fetch(`/identity/devices/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <section>
      <h3>Trusted devices</h3>
      <p>Enroll a phone or tablet, so you can make friends and use your services on the road.</p>
      <button
        onClick={() => {
          void issue();
        }}
      >
        Issue enrollment code
      </button>

      {error && <p role="alert">{error}</p>}

      {trusted && <p role="status">This device is now trusted.</p>}

      {issued && (
        <div>
          <p>
            On the new device, scan the QR code, or open <a href={enrollUrl()}>{enrollUrl()}</a> and type this code:{' '}
            <a href={enrollUrl(issued.code)}>
              <code>{issued.code}</code>
            </a>
          </p>
          {qr && <img src={qr} alt="Enrollment code QR" />}
          <p>Expires at {new Date(issued.expiresAt).toLocaleTimeString()}.</p>

          <form onSubmit={trustThisDevice}>
            <label htmlFor="trust-nickname">Name for this device</label>{' '}
            <input
              id="trust-nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="my phone"
              required
            />{' '}
            <button type="submit" disabled={trusting || !nickname.trim()}>
              {trusting ? 'Trusting…' : 'Trust this device'}
            </button>
          </form>
        </div>
      )}

      {devices.length === 0 ? (
        <p>No devices enrolled yet.</p>
      ) : (
        <ul>
          {devices.map((d) => (
            <li key={d.id}>
              <strong>{d.nickname}</strong> — {d.status}{' '}
              <button
                onClick={() => {
                  void remove(d.id);
                }}
              >
                {d.status === 'active' ? 'Revoke' : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The enroll page on this node, with the code filled in when one is given.
 * @complexity O(1)
 */
function enrollUrl(code?: string): string {
  const base = `${window.location.origin}/admin/enroll`;
  return code ? `${base}?code=${encodeURIComponent(code)}` : base;
}
