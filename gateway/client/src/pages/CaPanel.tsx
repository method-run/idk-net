import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';

type CaWarning = 'old-key-type' | 'ends-soon';

interface CaInfo {
  keyType: string;
  notBefore: string;
  notAfter: string;
  warnings: CaWarning[];
}

const WARNING_TEXT: Record<CaWarning, string> = {
  'old-key-type': 'This CA uses an older key type. New CAs use P-384. Replace it when you can.',
  'ends-soon': 'This CA ends within a year. Replace it before then, or your devices and friends stop trusting it.',
};

// Undefined while loading; null when the node has no CA.
function useCaInfo(): CaInfo | null | undefined {
  const [info, setInfo] = useState<CaInfo | null | undefined>(undefined);

  useEffect(() => {
    fetch('/identity/ca')
      .then(async (r) => setInfo(r.ok ? ((await r.json()) as CaInfo) : null))
      .catch(() => setInfo(null));
  }, []);

  return info;
}

/**
 * The Personal CA section in Settings. It shows the CA's key type, when it starts and ends,
 * and a warning when the CA has an older key type or ends within a year. Your devices
 * trust your node through this CA, and friends' nodes pin it from your contact card.
 */
export function CaPanel() {
  const info = useCaInfo();

  return (
    <section>
      <h3>Personal CA</h3>
      <p>Your devices trust your node through this CA. Friends&apos; nodes get it from your contact card.</p>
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
          <NextCa />
        </>
      )}
    </section>
  );
}

/**
 * Replace the CA, step 1: prepare a new CA and install it on each device. Nothing uses it
 * yet, so this breaks nothing. The owner can cancel it.
 */
function NextCa() {
  // Undefined while loading; null when there is no new CA.
  const [next, setNext] = useState<CaInfo | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/identity/ca/next')
      .then(async (r) => setNext(r.ok ? ((await r.json()) as CaInfo | null) : null))
      .catch(() => setNext(null));
  }, []);

  async function change(method: 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    const res = await fetch('/identity/ca/next', { method }).catch(() => null);
    setBusy(false);

    if (!res?.ok) {
      setError(method === 'POST' ? 'Could not prepare a new CA.' : 'Could not cancel the new CA.');
      return;
    }

    setNext(method === 'POST' ? ((await res.json()) as CaInfo) : null);
  }

  if (next === undefined) return null;

  return (
    <div role="group" aria-label="Replace the CA">
      <h4>Replace the CA</h4>
      {next === null ? (
        <>
          <p>
            Prepare a new P-384 CA, and install it on each computer and phone. Nothing uses it yet, so your devices and
            friends keep working.
          </p>
          <button onClick={() => void change('POST')} disabled={busy}>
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
          <button
            onClick={() => {
              if (window.confirm('Cancel the new CA? Devices that installed it can remove it.')) void change('DELETE');
            }}
            disabled={busy}
          >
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
  const info = useCaInfo();

  if (!info || info.warnings.length === 0) return null;

  return (
    <section>
      <h3>Personal CA</h3>
      {info.warnings.map((w) => (
        <p key={w}>{WARNING_TEXT[w]}</p>
      ))}
      <p>
        <Link to="/settings">See the CA in Settings</Link>
      </p>
    </section>
  );
}
