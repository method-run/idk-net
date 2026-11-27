import { useState, useEffect } from 'react';
import QRCode from 'qrcode';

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
 * The Trusted devices section in Settings. You make a one-time code, shown as text and
 * as a QR code that opens the enroll page with the code filled in, and a new phone
 * redeems it. The section lists your enrolled devices, with a Revoke button for each.
 */
export function TrustedDevices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');

  async function load() {
    const res = await fetch('/identity/devices');

    if (res.ok) setDevices(await res.json());
  }

  useEffect(() => { void load(); }, []);

  async function issue() {
    setError('');

    const res = await fetch('/identity/enroll-codes', { method: 'POST' });

    if (!res.ok) {
      setError('Could not issue an enrollment code.');
      return;
    }

    const data = (await res.json()) as IssuedCode;
    setIssued(data);
    // Scanning the QR code opens the enroll page on this node with the code filled in.
    const url = `${window.location.origin}/admin/enroll?code=${encodeURIComponent(data.code)}`;
    setQr(await QRCode.toDataURL(url));
  }

  async function revoke(id: string) {
    await fetch(`/identity/devices/${id}/revoke`, { method: 'POST' });
    await load();
  }

  return (
    <section>
      <h3>Trusted devices</h3>
      <p>Enroll a phone or tablet, so you can make friends and use your services on the road.</p>
      <button onClick={() => { void issue(); }}>Issue enrollment code</button>

      {error && <p role="alert">{error}</p>}

      {issued && (
        <div>
          <p>On the new device, open this node and enter this code, or scan the QR code:</p>
          <p><code>{issued.code}</code></p>
          {qr && <img src={qr} alt="Enrollment code QR" />}
          <p>Expires at {new Date(issued.expiresAt).toLocaleTimeString()}.</p>
        </div>
      )}

      {devices.length === 0 ? (
        <p>No devices enrolled yet.</p>
      ) : (
        <ul>
          {devices.map((d) => (
            <li key={d.id}>
              <strong>{d.nickname}</strong> — {d.status}
              {d.status === 'active' && (
                <button onClick={() => { void revoke(d.id); }}>Revoke</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
