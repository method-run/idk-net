import { useState, useEffect, useCallback } from 'react';
import { Link } from '@tanstack/react-router';
import { canOpen } from './TrustMode.tsx';

type CaWarning = 'old-key-type' | 'ends-soon' | 'no-name-limit';

interface CaInfo {
  keyType: string;
  notBefore: string;
  notAfter: string;
  warnings: CaWarning[];
}

const WARNING_TEXT: Record<CaWarning, string> = {
  'old-key-type': 'This CA uses an older key type. New CAs use P-384. Replace it when you can.',
  'ends-soon': 'This CA ends within a year. Replace it before then, or your devices stop trusting it.',
  'no-name-limit':
    'This CA can sign any name, so a stolen CA key could fake any website to your devices. New CAs sign only .idknet, localhost, .local, and .home.arpa names, and IP addresses. Replace it when you can.',
};

/**
 * The Personal CA section in Settings. It shows the CA's key type, when it starts and ends,
 * and a warning when the CA has an older key type, has no name limit, or ends within a year.
 * Your devices trust your node through this CA.
 */
export function CaPanel() {
  // Null when the node has no CA. Reloaded after a switch.
  const [info, , reload] = useLoad<CaInfo>('/identity/ca');

  return (
    <section>
      <h3>Personal CA</h3>
      <p>
        Your devices trust your node through this CA. It works for .idknet, localhost, .local, and .home.arpa names, and
        for any IP address. Your Duck DNS name uses Let&apos;s Encrypt instead.
      </p>
      {info === null && <p>Your node has no personal CA yet. It makes one when it starts.</p>}
      {info && (
        <>
          <dl>
            <dt>Key type</dt>
            <dd>{info.keyType}</dd>
            <dt>Made</dt>
            <dd>{new Date(info.notBefore).toLocaleDateString()}</dd>
            <dt>Ends</dt>
            <dd>{new Date(info.notAfter).toLocaleDateString()}</dd>
          </dl>
          {info.warnings.map((w) => (
            <p key={w} role="alert">
              {WARNING_TEXT[w]}
            </p>
          ))}
          <p>
            <a href="/identity/ca-cert">Download the CA</a>
          </p>
          <ReplaceCa onSwitched={reload} />
        </>
      )}
    </section>
  );
}

interface Overlap {
  endsAt: string;
  latestEnd: string;
}

interface CaHolder {
  nickname: string;
  hasNewCa: boolean;
}

interface DoorUse {
  name: string;
  letsEncrypt: boolean;
}

type DeviceCaState = 'has-new-ca' | 'not-yet' | 'not-tested' | 'not-needed';

interface DeviceCaRow {
  nickname: string;
  state: DeviceCaState;
  /** The app's own address, or null when not seen yet. */
  home: DoorUse | null;
  /** The road screen's address, or null when not seen yet. */
  road: DoorUse | null;
}

interface ReplacementStatus {
  friends: CaHolder[];
  devices: DeviceCaRow[];
  everyone: boolean;
}

const DEVICE_STATE_TEXT: Record<DeviceCaState, string> = {
  'has-new-ca': 'has the new CA',
  'not-yet': 'not yet',
  'not-tested': 'needs the new CA, not tested',
  'not-needed': "not needed, uses Let's Encrypt",
};

// A device needs attention while it is on one of these.
const WAITING_STATES: DeviceCaState[] = ['not-yet', 'not-tested'];

// Each device, with its state and the addresses it used at home and on the road.
function DeviceRows({ devices }: { devices: DeviceCaRow[] }) {
  return (
    <>
      <h5>Your devices</h5>
      {devices.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul>
          {devices.map((d) => {
            const seen = [d.home && `home: ${d.home.name}`, d.road && `road: ${d.road.name}`].filter(Boolean);

            return (
              <li key={d.nickname}>
                {d.nickname}: {DEVICE_STATE_TEXT[d.state]}
                {seen.length > 0 && <small> ({seen.join(', ')})</small>}
              </li>
            );
          })}
        </ul>
      )}
      <p>
        <small>
          A device has the new CA once its app opens at home. An app at a Duck DNS address gets Let&apos;s Encrypt, so
          it can not run the test.
        </small>
      </p>
    </>
  );
}

// The list of friends, each with or without the new CA.
function Holders({ title, holders }: { title: string; holders: CaHolder[] }) {
  return (
    <>
      <h5>{title}</h5>
      {holders.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul>
          {holders.map((h) => (
            <li key={h.nickname}>
              {h.nickname}: {h.hasNewCa ? 'has the new CA' : 'not yet'}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Who has the new CA during the overlap: each friend, and each trusted device. When
 * everyone has it, the owner can end the overlap early.
 */
function OverlapStatus() {
  const [status] = useLoad<ReplacementStatus>('/identity/ca/overlap/status');

  if (!status) return null;

  return (
    <div role="group" aria-label="Who has the new CA">
      <Holders title="Friends" holders={status.friends} />
      <DeviceRows devices={status.devices} />
      {status.everyone && <p role="status">Everyone has the new CA. You can end the overlap now.</p>}
    </div>
  );
}

// Undefined while loading; null when there is none.
function useLoad<T>(url: string): [T | null | undefined, (value: T | null) => void, () => void] {
  const [value, setValue] = useState<T | null | undefined>(undefined);
  const load = useCallback(() => {
    fetch(url)
      .then(async (r) => setValue(r.ok ? ((await r.json()) as T | null) : null))
      .catch(() => setValue(null));
  }, [url]);

  useEffect(load, [load]);
  return [value, setValue, load];
}

/**
 * Replace the CA: prepare a new CA and install it on each device, then switch. After the
 * switch, the public door also lets in callers that trust only the old CA, until the overlap
 * ends. The owner can extend the overlap, or end it at once.
 */
function ReplaceCa(props: { onSwitched: () => void }) {
  const [next, setNext] = useLoad<CaInfo>('/identity/ca/next');
  const [overlap, setOverlap] = useLoad<Overlap>('/identity/ca/overlap');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // After the switch, this browser may not trust the new CA yet.
  const [needsNewCa, setNeedsNewCa] = useState(false);

  // Call a route; on success, hand its answer on. On failure, show the node's reason.
  async function call<T>(method: 'POST' | 'DELETE', url: string, failure: string): Promise<T | undefined> {
    setBusy(true);
    setError('');
    const res = await fetch(url, { method }).catch(() => null);
    setBusy(false);

    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? failure);
      return undefined;
    }

    return (await res.json()) as T;
  }

  async function prepare() {
    const info = await call<CaInfo>('POST', '/identity/ca/next', 'Could not prepare a new CA.');

    if (info) setNext(info);
  }

  async function cancel() {
    if (!window.confirm('Cancel the new CA? Devices that installed it can remove it.')) return;
    if (await call('DELETE', '/identity/ca/next', 'Could not cancel the new CA.')) setNext(null);
  }

  async function switchCa() {
    const ok = window.confirm(
      'Switch to the new CA? Your friends get your new card at once. For 30 days, the public door also lets in ' +
        'friends and phones that have only the old CA. At home, every device needs the new CA.',
    );

    if (!ok) return;

    const result = await call<Overlap>('POST', '/identity/ca/switch', 'Could not switch to the new CA.');

    if (!result) return;

    setNext(null);
    setOverlap(result);
    props.onSwitched();

    if (!(await canOpen(window.location.origin))) setNeedsNewCa(true);
  }

  async function extend() {
    const result = await call<Overlap>('POST', '/identity/ca/overlap/extend', 'Could not extend the overlap.');

    if (result) setOverlap(result);
  }

  async function end() {
    const ok = window.confirm(
      'End the overlap now? The old CA key is deleted. Friends and phones that have only the old CA can no ' +
        'longer reach your node.',
    );

    if (ok && (await call('DELETE', '/identity/ca/overlap', 'Could not end the overlap.'))) setOverlap(null);
  }

  if (next === undefined || overlap === undefined) return null;

  return (
    <div role="group" aria-label="Replace the CA">
      <h4>Replace the CA</h4>
      {needsNewCa && (
        <div role="alert">
          <p>
            This browser does not trust the new CA yet. Reload the page and accept the warning, download the CA, and
            install it. Then reload again.
          </p>
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      )}
      {overlap ? (
        <>
          <p>
            You switched to the new CA. Until {new Date(overlap.endsAt).toLocaleDateString()}, the public door also lets
            in friends and phones that have only the old CA. After that, the node deletes the old CA key.
          </p>
          <OverlapStatus />
          <button
            onClick={() => void extend()}
            disabled={busy || Date.parse(overlap.endsAt) >= Date.parse(overlap.latestEnd)}
          >
            Extend by 30 days
          </button>{' '}
          <button onClick={() => void end()} disabled={busy}>
            End the overlap now
          </button>
        </>
      ) : next === null ? (
        <>
          <p>
            Prepare a new P-384 CA, and install it on each computer and phone. Nothing uses it yet, so your devices and
            friends keep working.
          </p>
          <button onClick={() => void prepare()} disabled={busy}>
            {busy ? 'Preparing…' : 'Prepare a new CA'}
          </button>
        </>
      ) : (
        <>
          <p>
            New CA: {next.keyType}, ends {new Date(next.notAfter).toLocaleDateString()}. Install it on each computer and
            phone, next to the current CA. Both work until you switch.
          </p>
          <p>
            <a href="/identity/ca-cert/next">Download the new CA</a>
          </p>
          <button onClick={() => void switchCa()} disabled={busy}>
            Switch to the new CA
          </button>{' '}
          <button onClick={() => void cancel()} disabled={busy}>
            Cancel the new CA
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/**
 * A notice on Home when the personal CA has a warning, with a link to the CA in Settings.
 * It shows nothing when the CA is fine.
 */
export function CaNotice() {
  const [info] = useLoad<CaInfo>('/identity/ca');
  const [overlap] = useLoad<Overlap>('/identity/ca/overlap');
  const [status] = useLoad<ReplacementStatus>('/identity/ca/overlap/status');
  const waiting = status
    ? status.friends.filter((f) => !f.hasNewCa).length +
      status.devices.filter((d) => WAITING_STATES.includes(d.state)).length
    : 0;

  if ((!info || info.warnings.length === 0) && !overlap) return null;

  return (
    <section>
      <h3>Personal CA</h3>
      {info?.warnings.map((w) => (
        <p key={w}>{WARNING_TEXT[w]}</p>
      ))}
      {overlap && (
        <p>
          Your node is replacing its CA. The old CA works until {new Date(overlap.endsAt).toLocaleDateString()}.{' '}
          {status?.everyone
            ? 'Everyone has the new CA. You can end the overlap now.'
            : `${waiting} ${waiting === 1 ? 'friend or device does' : 'friends and devices do'} not have the new CA yet.`}
        </p>
      )}
      <p>
        <Link to="/settings">See the CA in Settings</Link>
      </p>
    </section>
  );
}
