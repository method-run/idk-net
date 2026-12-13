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
        </>
      )}
    </section>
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
