import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { enrollThisDevice } from '../lib/enroll.ts';
import { ANCHOR, anchorHref } from '../lib/anchors.ts';
import { rowLabel } from '../lib/row-label.ts';
import { settingsPart } from './settings-parts.ts';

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
export function TrustedDevices(props: {
  /** In the easy mode, the bare Duck DNS name's origin on the public apps door. The code then opens the trust page there. */
  publicAppOrigin?: string | null;
}) {
  const enrollUrl = (code?: string) => enrollLink(props.publicAppOrigin ?? null, code);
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
    // Scanning the QR code opens the enroll page, or in the easy mode the trust page, with the code filled in.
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
    <section id={ANCHOR.trustedDevices}>
      <h2>{settingsPart(ANCHOR.trustedDevices).title}</h2>
      <p>
        A trusted device is a phone or tablet that you enroll. It opens the road screen with no password. There, you
        make friends and use your services away from home.
      </p>
      {props.publicAppOrigin && (
        <p>
          Your road screen and your apps: <a href={`${props.publicAppOrigin}/`}>{`${props.publicAppOrigin}/`}</a>. Open
          it on a trusted device, and install it from the browser&apos;s menu. It works at home and on the road.
        </p>
      )}

      <h3>Enroll a phone or tablet</h3>
      <ol>
        <li>Connect the phone to your home network.</li>
        <li>
          The phone must trust your node: see{' '}
          <a href={anchorHref(ANCHOR.deviceTrust)}>{settingsPart(ANCHOR.deviceTrust).title}</a>. In the private way,
          install your <a href={anchorHref(ANCHOR.personalCa)}>personal CA</a> on the phone first. In the easy way, the
          phone needs no install.
        </li>
        <li>
          Open this page by an address that the phone can open too. An address with localhost works only on this
          computer.
        </li>
        <li>Issue an enrollment code, and scan its QR code with the phone.</li>
      </ol>
      <p>
        <button
          type="button"
          onClick={() => {
            void issue();
          }}
        >
          Issue enrollment code
        </button>
      </p>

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
          <p>The code works one time. It expires at {new Date(issued.expiresAt).toLocaleTimeString()}.</p>

          <form onSubmit={trustThisDevice}>
            <p>To enroll the device that you use now, give it a name here.</p>
            <label htmlFor="trust-nickname">Name for this device</label>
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

      <h3>Enrolled devices</h3>
      {devices.length === 0 ? (
        <p>No devices enrolled yet.</p>
      ) : (
        <ul>
          {devices.map((d) => {
            const row = rowLabel('device', d.id);

            return (
              <li key={d.id}>
                <strong id={row.nameId}>{d.nickname}</strong> — {d.status} <DeviceDates device={d} />{' '}
                <button
                  type="button"
                  {...row.control('remove')}
                  onClick={() => {
                    void remove(d.id);
                  }}
                >
                  {d.status === 'active' ? 'Revoke' : 'Remove'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * When a device was enrolled, and when it last reached the node. A device that you no
 * longer see here for a long time is one to revoke.
 *
 * @complexity O(1)
 */
function DeviceDates({ device }: { device: Device }) {
  const parts = [
    device.enrolledAt && `enrolled ${new Date(device.enrolledAt).toLocaleDateString()}`,
    device.lastSeenAt && `last seen ${new Date(device.lastSeenAt).toLocaleDateString()}`,
  ].filter(Boolean);

  if (parts.length === 0) return null;

  return <small>({parts.join(', ')})</small>;
}

/**
 * Where a new device redeems a code, with the code filled in when one is given: in the easy
 * mode, the trust page at the bare Duck DNS name, because your apps' device check runs there;
 * otherwise the enroll page on this node.
 * @complexity O(1)
 */
function enrollLink(publicAppOrigin: string | null, code?: string): string {
  const base = publicAppOrigin ? `${publicAppOrigin}/.idk-door/trust` : `${window.location.origin}/admin/enroll`;
  return code ? `${base}?code=${encodeURIComponent(code)}` : base;
}
