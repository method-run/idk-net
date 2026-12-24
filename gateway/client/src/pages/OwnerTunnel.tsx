import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ANCHOR, anchorHref } from '../lib/anchors.ts';
import { rowLabel } from '../lib/row-label.ts';
import { TUNNEL_NAME_MAX, tunnelFileName, tunnelName } from '../lib/tunnel-file-name.ts';
import { settingsPart } from './settings-parts.ts';

// The same limit as the node's.
const DEVICE_NAME_MAX = 64;
// The default UDP port, until the node says which one it uses.
const DEFAULT_PORT = 51820;
// The QR code holds a key, so it is drawn large and shown at most this wide. A phone's
// camera then reads it from a laptop screen.
const QR_PIXELS = 560;
const QR_SHOWN_MAX = '280px';
// A finger needs a target at least this big.
const TOUCH_TARGET = { minHeight: '44px', minWidth: '44px' };

const MESSAGES = {
  load: 'Could not read the tunnel settings.',
  add: 'Could not add the device.',
  revoke: 'Could not revoke the device.',
  signedOut: 'Your session ended. Sign in again, then try again.',
};

interface TunnelDevice {
  id: string;
  name: string;
  address: string;
  createdAt: string;
  /** True when the device's config names an old address, port, or subnet. */
  outdated?: boolean;
}

/** The tunnel's state, as `GET /owner-tunnel` gives it. */
export interface TunnelStatus {
  configured: boolean;
  running: boolean;
  /** False when the wireguard container stopped applying changes. */
  applying: boolean;
  /** True when the node could not write its last config. The tunnel is then off. */
  writeFailed: boolean;
  port: number | null;
  endpoint: {
    host: string;
    source: 'duckdns' | 'public-endpoint' | 'detected-ip';
    warning: 'duckdns-failing' | null;
  } | null;
  nodeAddress: string | null;
  hashDomain: string | null;
  nodeKeyFingerprint: string | null;
  devices: TunnelDevice[];
  /** The device you use now, when you came through the tunnel. */
  thisDeviceId?: string | null;
}

/** A device you just added, with its config. The page shows it once. */
interface AddedDevice {
  name: string;
  config: string;
  qr: string;
}

/**
 * The error for an answer that is not ok: the session message for 401, else the node's
 * own words, else the fallback.
 *
 * @complexity O(1)
 */
async function errorFor(res: Response, fallback: string): Promise<string> {
  if (res.status === 401) return MESSAGES.signedOut;

  const body = (await res.json().catch(() => ({}))) as { error?: string };

  return body.error ?? fallback;
}

/**
 * True when this is the device you use now: you came through its tunnel.
 *
 * @complexity O(1)
 */
function isThisDevice(device: TunnelDevice, status: TunnelStatus | null): boolean {
  return Boolean(status?.thisDeviceId) && device.id === status?.thisDeviceId;
}

/**
 * The tunnel part of Settings. You add a device by name, and the node shows its WireGuard
 * config once, as a QR code and a `.conf` download. The steps say what to tap on each
 * platform. The list shows your active devices, with Revoke, and marks the device you use now.
 *
 * @complexity O(n) in the number of devices, plus one network round trip for each action
 */
export function OwnerTunnel() {
  const [status, setStatus] = useState<TunnelStatus | null>(null);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<AddedDevice | null>(null);
  const [error, setError] = useState('');
  // Set when you revoked the device you use now: the page can not reach the node any more.
  const [revokedHere, setRevokedHere] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      const res = await fetch('/owner-tunnel');

      if (!res.ok) {
        setError(await errorFor(res, MESSAGES.load));
        return;
      }

      setStatus((await res.json()) as TunnelStatus);
    } catch {
      setError(MESSAGES.load);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setAdding(true);

    try {
      const res = await fetch('/owner-tunnel/devices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });

      if (!res.ok) {
        setError(await errorFor(res, MESSAGES.add));
        return;
      }

      const body = (await res.json()) as { config?: string };

      if (!body.config) {
        setError(MESSAGES.add);
        return;
      }

      const qr = await QRCode.toDataURL(body.config, { width: QR_PIXELS, errorCorrectionLevel: 'M' });
      setAdded({ name: name.trim(), config: body.config, qr });
      setName('');
    } catch {
      setError(MESSAGES.add);
    } finally {
      setAdding(false);
    }

    await load();
  }

  async function revoke(device: TunnelDevice) {
    const here = isThisDevice(device, status);
    const question = here
      ? `Revoke ${device.name}, the device you are using now? Its tunnel stops, and this page stops working here ` +
        'at once. To use it again, add it again from another device or on your home network.'
      : `Revoke ${device.name}? It can no longer reach your node through the tunnel. ` +
        'If you use it away from home now, you lose the admin page until you are home.';

    if (!window.confirm(question)) return;

    setError('');

    try {
      const res = await fetch(`/owner-tunnel/devices/${device.id}/revoke`, { method: 'POST' });

      if (!res.ok) {
        setError(await errorFor(res, MESSAGES.revoke));
      } else if (here) {
        // This device can not reach the node now, so a reload would only fail. Take the row
        // off the page, and say what happened.
        setStatus((s) => (s ? { ...s, devices: s.devices.filter((d) => d.id !== device.id) } : s));
        setRevokedHere(
          `${device.name} is revoked. This page can not reach your node from here now. ` +
            'To use this device again, add it again from another device or on your home network.',
        );
        return;
      }
    } catch {
      setError(MESSAGES.revoke);
    }

    await load();
  }

  function done() {
    setAdded(null);
    nameInput.current?.focus();
  }

  const part = settingsPart(ANCHOR.ownerTunnel);
  const port = status?.port ?? DEFAULT_PORT;

  return (
    <section id={ANCHOR.ownerTunnel}>
      <h2>{part.title}</h2>
      <p>
        Your phone, tablet, or computer opens your apps at their names, such as <code>https://social.…idknet/</code>,
        and this admin page, through a WireGuard tunnel to your node. It works at home and on the road. Only traffic to
        your node goes through the tunnel. Websites and other apps go direct.
      </p>
      <p>
        This tunnel is not the same as{' '}
        <a href={anchorHref(ANCHOR.trustedDevices)}>{settingsPart(ANCHOR.trustedDevices).title}</a>. A trusted device
        signs in to your services without the password. The tunnel is the way to your node from outside your home.
      </p>

      {status && <TunnelState status={status} />}

      {status?.configured && (
        <>
          <h3>Add a device</h3>
          <ol>
            <li>Forward UDP port {port} on your router to the node's computer. Never forward port 8444 or port 443.</li>
            <li>
              The device must trust your node: see{' '}
              <a href={anchorHref(ANCHOR.deviceTrust)}>{settingsPart(ANCHOR.deviceTrust).title}</a>.
            </li>
            <li>Install the official WireGuard app on the device, from its app store.</li>
            <li>
              Give the device a name here, and add it. Each device needs its own entry: two devices with one entry take
              the tunnel from each other.
            </li>
          </ol>

          {status.endpoint?.source === 'detected-ip' && (
            <p>
              <strong>Your node's address can change.</strong> If it does, this device stops working until you add it
              again. Duck DNS avoids this: see{' '}
              <a href={anchorHref(ANCHOR.publicAddress)}>{settingsPart(ANCHOR.publicAddress).title}</a>.
            </p>
          )}

          <form onSubmit={add}>
            <label htmlFor="tunnel-device-name">Device name</label>{' '}
            <input
              id="tunnel-device-name"
              ref={nameInput}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Pixel"
              maxLength={DEVICE_NAME_MAX}
              required
              style={TOUCH_TARGET}
            />{' '}
            <button type="submit" disabled={adding || !name.trim() || !status.endpoint} style={TOUCH_TARGET}>
              {adding ? 'Adding…' : 'Add device'}
            </button>
          </form>
        </>
      )}

      {error && <p role="alert">{error}</p>}
      {revokedHere && <p role="status">{revokedHere}</p>}

      {added && status && <AddedDeviceSteps added={added} status={status} onDone={done} />}

      {status?.configured && (
        <DeviceList
          devices={status.devices}
          notApplying={status.running && !status.applying && !status.writeFailed}
          thisDeviceId={status.thisDeviceId ?? null}
          onRevoke={(d) => void revoke(d)}
        />
      )}
    </section>
  );
}

/**
 * The tunnel's state: off, a failed write, no public address, not running, or on, with the
 * address that a device's config names.
 *
 * @complexity O(1)
 */
function TunnelState({ status }: { status: TunnelStatus }) {
  if (!status.configured) {
    return (
      <p>
        The tunnel is off. The gateway log says why, in lines that start with <code>[tunnel]</code>. On the node's
        computer, run <code>docker compose logs gateway</code>.
      </p>
    );
  }

  if (status.writeFailed) {
    return (
      <p role="alert">
        <strong>The tunnel is off.</strong> The node could not write its settings, so no device can connect, and a
        revoke is not applied yet. The node tries again each time you open this page. See the gateway log lines that
        start with <code>[tunnel]</code>.
      </p>
    );
  }

  const duckdnsFailing = status.endpoint?.warning === 'duckdns-failing' && (
    <p>
      Duck DNS did not update your address the last time, so new devices connect to <code>{status.endpoint.host}</code>.
      Check Duck DNS in <a href={anchorHref(ANCHOR.publicAddress)}>{settingsPart(ANCHOR.publicAddress).title}</a>.
    </p>
  );

  if (!status.endpoint) {
    return (
      <p>
        The tunnel needs your node's public address. Set it in{' '}
        <a href={anchorHref(ANCHOR.publicAddress)}>{settingsPart(ANCHOR.publicAddress).title}</a>.
      </p>
    );
  }

  const address = `${status.endpoint.host}:${status.port ?? DEFAULT_PORT}`;
  const key = status.nodeKeyFingerprint && (
    <>
      {' '}
      The node's key starts with <code>{status.nodeKeyFingerprint}</code>.
    </>
  );

  if (!status.running) {
    return (
      <>
        <p>
          The tunnel is not running. On the node's computer, run <code>docker compose up -d</code>, and see{' '}
          <code>docker compose logs wireguard</code>. Devices will connect to <code>{address}</code>.{key}
        </p>
        {duckdnsFailing}
      </>
    );
  }

  return (
    <>
      <p>
        The tunnel is on. Devices connect to <code>{address}</code> (UDP).{key}
      </p>
      {duckdnsFailing}
    </>
  );
}

/**
 * The QR code, the `.conf` download, and what to tap on each platform, for the device you
 * just added. The config holds the device's key, and the node does not keep it, so the page
 * shows it until you choose Done. The heading takes the focus, so a screen reader reads
 * the steps next.
 *
 * @complexity O(1)
 */
function AddedDeviceSteps({ added, status, onDone }: { added: AddedDevice; status: TunnelStatus; onDone(): void }) {
  const fileName = tunnelFileName(added.name);
  const href = `data:text/plain;charset=utf-8,${encodeURIComponent(added.config)}`;
  const own = status.hashDomain ? `${status.hashDomain}.idknet` : '<hash>.idknet';
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, [added]);

  return (
    <div aria-label={`Tunnel for ${added.name}`} role="region">
      <h3 ref={heading} tabIndex={-1}>
        Set up {added.name}
      </h3>
      <p>
        <strong>This QR code and this file hold the device's key. The page shows them only now:</strong> your node does
        not keep the key. If you lose them, revoke the device and add it again.
      </p>
      <img
        src={added.qr}
        alt={`WireGuard QR code for ${added.name}`}
        style={{ width: '100%', maxWidth: QR_SHOWN_MAX, height: 'auto' }}
      />
      <p>
        <a href={href} download={fileName}>
          Download {fileName}
        </a>
      </p>
      <p>Delete the downloaded file after you import it: it holds the device's key.</p>

      <h4>Another device: scan the code</h4>
      <ul>
        <li>
          <strong>Android:</strong> in the WireGuard app, tap +, then <strong>Scan from QR code</strong>.
        </li>
        <li>
          <strong>iPhone and iPad:</strong> in the WireGuard app, tap +, then <strong>Create from QR code</strong>. iOS
          asks to add a VPN configuration. Tap <strong>Allow</strong>: it is the button on the left. "Don't Allow" gives
          the error "Reading or writing the configuration failed".
        </li>
        <li>
          <strong>Mac:</strong> the WireGuard app has no QR scanner. Download the file, then choose{' '}
          <strong>Import Tunnel(s) from File</strong>.
        </li>
      </ul>

      <h4>This phone: import the file</h4>
      <p>
        Download the file. In the WireGuard app, tap +, then <strong>Import from file or archive</strong> on Android, or{' '}
        <strong>Create from file or archive</strong> on iPhone and iPad, and pick the file.
      </p>

      <p>
        The app asks for a tunnel name: at most {TUNNEL_NAME_MAX} letters, digits, or <code>_=+.-</code>, such as{' '}
        <code>{tunnelName(added.name)}</code>. If you added this device before, delete the old tunnel in the app first.
      </p>
      <p>
        <strong>Android:</strong> if <code>.idknet</code> names fail, set Private DNS to Off (Settings → Network →
        Private DNS).
      </p>

      <p>
        Turn the tunnel on. Then open <code>https://{own}/admin/</code>, or an app at{' '}
        <code>https://&lt;app&gt;.{own}/</code>.
      </p>
      <p>
        While the tunnel is on, the device sends every name lookup to your node. When your node is down, or its public
        address changes, no name works and most apps stop: turn the tunnel off until the node is back.
      </p>

      <button type="button" onClick={onDone} style={TOUCH_TARGET}>
        Done
      </button>
    </div>
  );
}

/**
 * Your devices on the tunnel, with Revoke for each. A revoked device leaves the list. The
 * device you use now says so, and a warning shows when the tunnel stopped applying changes.
 *
 * @complexity O(n) in the number of devices
 */
function DeviceList({
  devices,
  notApplying,
  thisDeviceId,
  onRevoke,
}: {
  devices: TunnelDevice[];
  notApplying: boolean;
  /** The device you use now, when you came through the tunnel. */
  thisDeviceId: string | null;
  onRevoke(device: TunnelDevice): void;
}) {
  return (
    <>
      <h3>Devices on the tunnel</h3>
      {notApplying && (
        <p role="alert">
          <strong>The tunnel is not applying changes.</strong> A device that you add or revoke now does not change the
          tunnel. On the node's computer, run <code>docker compose up -d wireguard</code>, and see{' '}
          <code>docker compose logs wireguard</code>.
        </p>
      )}
      <p>
        A revoke ends the device's tunnel, and a password sign-in made through it. A sign-in that the device made on
        your home network, not through the tunnel, lasts until you sign out, at most 7 days.
      </p>
      {devices.length === 0 ? (
        <p>No devices yet.</p>
      ) : (
        <ul>
          {devices.map((d) => {
            const row = rowLabel('tunnel-device', d.id);
            const revokeProps = row.control('revoke');
            const here = d.id === thisDeviceId;
            const hereId = `tunnel-device-this-${d.id}`;

            return (
              <li key={d.id}>
                <strong id={row.nameId}>{d.name}</strong>
                {here && <span id={hereId}> (this device)</span>} — <code>{d.address}</code>{' '}
                <small>(added {new Date(d.createdAt).toLocaleDateString()})</small>{' '}
                <button
                  type="button"
                  {...revokeProps}
                  // A screen reader says "Revoke Pixel (this device)" on the device you use now.
                  aria-labelledby={
                    here ? `${revokeProps['aria-labelledby']} ${hereId}` : revokeProps['aria-labelledby']
                  }
                  onClick={() => onRevoke(d)}
                  style={TOUCH_TARGET}
                >
                  Revoke
                </button>
                {d.outdated && <p>This device has the old address. Revoke it and add it again.</p>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
