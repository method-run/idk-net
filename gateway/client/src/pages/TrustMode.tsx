import { useState, useEffect } from 'react';

export type TrustModeName = 'easy' | 'private';

export interface TrustStatus {
  trustMode: TrustModeName;
  /** The host LAN IP from the sidecar, or null when the node does not know it. */
  lanIp: string | null;
  hasCert: boolean;
  /** The names the stored certificate covers. */
  names: string[];
  notAfter: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
}

/** Where this page is open. A prop, so tests can set it. */
export interface PageLocation {
  hostname: string;
  port: string;
}

const DUCKDNS_SUFFIX = '.duckdns.org';

/**
 * The admin page by the admin name, on the port this page uses. Settings opens on the admin
 * door, so its port is the admin door's port.
 *
 * @complexity O(1)
 */
export function adminNameUrl(adminName: string, location: PageLocation = window.location): string {
  return `https://${adminName}${DUCKDNS_SUFFIX}${location.port ? `:${location.port}` : ''}/admin/`;
}

/** A link that opens the admin page by the admin name in a new tab, to test that it works. */
export function AdminNameLink(props: { adminName: string; location?: PageLocation }) {
  const url = adminNameUrl(props.adminName, props.location);

  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  );
}

/** Save the trust mode on the node. The node applies it at once, with no restart. */
export async function saveTrustMode(mode: TrustModeName): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/identity/trust-mode', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });

  if (res.ok) return { ok: true };

  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, error: body.error ?? 'Could not save the trust mode' };
}

/**
 * The warning before you leave the easy way, by switching to private or by disconnecting
 * Duck DNS. Devices then need the personal CA. On a Duck DNS address, this address stops
 * working, so the warning links to the LAN address, and checks that this browser can open it.
 */
export function LeaveEasyWarning(props: {
  lanIp: string | null;
  location?: PageLocation;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const location = props.location ?? window.location;
  const onDuckdns = location.hostname.endsWith(DUCKDNS_SUFFIX);
  const lanOrigin = props.lanIp ? `https://${props.lanIp}${location.port ? `:${location.port}` : ''}` : null;
  // Null while checking, or when there is nothing to check.
  const [lanTrusted, setLanTrusted] = useState<boolean | null>(null);

  useEffect(() => {
    if (!onDuckdns || !lanOrigin) return;

    // A no-cors request fails only when the connection fails, as it does when this
    // browser does not trust the certificate at the LAN address.
    fetch(`${lanOrigin}/identity`, { mode: 'no-cors' })
      .then(() => setLanTrusted(true))
      .catch(() => setLanTrusted(false));
  }, [onDuckdns, lanOrigin]);

  return (
    <div role="group" aria-label="Before you leave the easy way">
      <p>Each device must install your personal CA to keep trusting your node.</p>
      {onDuckdns && (
        <p>
          This address stops working.{' '}
          {lanOrigin ? (
            <>
              Open the admin page at <a href={`${lanOrigin}/admin/settings`}>{`${lanOrigin}/admin/settings`}</a>.
            </>
          ) : (
            <>Open the admin page by your node&apos;s LAN address.</>
          )}
        </p>
      )}
      {lanTrusted === false && (
        <p role="alert">This browser does not trust your personal CA yet. Download and install it first.</p>
      )}
      <p>
        <a href="/identity/ca-cert">Download the CA</a>
      </p>
      <p>
        <button onClick={props.onConfirm}>{props.confirmLabel}</button> <button onClick={props.onCancel}>Cancel</button>
      </p>
    </div>
  );
}

/**
 * The "How devices trust your node" section in Settings. Private: each device installs the
 * personal CA. Easy: the doors also send a Let's Encrypt certificate for the Duck DNS name,
 * so a browser needs no install. Easy needs Duck DNS. Leaving easy shows a warning first.
 */
export function TrustModeSection(props: {
  status: TrustStatus;
  hasDuckdns: boolean;
  /** The admin name without `.duckdns.org`, when one is set. */
  adminName?: string | null;
  onSaved: () => void;
  location?: PageLocation;
}) {
  const { status } = props;
  const adminHost = props.adminName ? `${props.adminName}${DUCKDNS_SUFFIX}` : null;
  const adminCovered = adminHost !== null && status.names.includes(adminHost);
  const [leaving, setLeaving] = useState(false);
  const [justTurnedOn, setJustTurnedOn] = useState(false);
  const [error, setError] = useState('');

  async function choose(mode: TrustModeName) {
    setError('');
    const result = await saveTrustMode(mode);

    if (!result.ok) {
      setError(result.error ?? '');
      return;
    }

    setLeaving(false);
    setJustTurnedOn(mode === 'easy');
    props.onSaved();
  }

  const easy = status.trustMode === 'easy';

  return (
    <section>
      <h3>How devices trust your node</h3>
      <fieldset>
        <legend>Trust</legend>
        <label>
          <input
            type="radio"
            name="trust-mode"
            checked={!easy || leaving}
            onChange={() => (easy ? setLeaving(true) : undefined)}
          />
          Private: each device installs your personal CA
        </label>
        <label>
          <input
            type="radio"
            name="trust-mode"
            checked={easy && !leaving}
            disabled={!props.hasDuckdns && !easy}
            onChange={() => (leaving ? setLeaving(false) : choose('easy'))}
          />
          Easy: browsers trust your Duck DNS name with no install, through Let&apos;s Encrypt
        </label>
      </fieldset>

      {!props.hasDuckdns && !easy && <p>Set up Duck DNS under Host first.</p>}
      {error && <p role="alert">{error}</p>}

      {leaving && (
        <LeaveEasyWarning
          lanIp={status.lanIp}
          location={props.location}
          confirmLabel="Switch to private"
          onConfirm={() => choose('private')}
          onCancel={() => setLeaving(false)}
        />
      )}

      {justTurnedOn && !status.hasCert && <p>Getting a certificate. This takes a minute or two.</p>}

      {easy && !leaving && (
        <>
          <p>
            {status.hasCert && status.notAfter
              ? `Certificate for ${status.names.join(' and ')}, valid until ${new Date(status.notAfter).toLocaleDateString()}.`
              : 'No certificate yet.'}
          </p>
          {adminHost && status.hasCert && !adminCovered && !status.lastError && (
            <p>Getting a certificate that also covers {adminHost}. This takes a minute or two.</p>
          )}
          {props.adminName && adminCovered && (
            <p>
              Try it: <AdminNameLink adminName={props.adminName} location={props.location} />
            </p>
          )}
          {status.lastAttemptAt && (
            <p>
              <small>Last attempt: {new Date(status.lastAttemptAt).toLocaleString()}</small>
            </p>
          )}
          {status.lastError && <p role="alert">The last attempt failed: {status.lastError}</p>}
        </>
      )}
    </section>
  );
}
