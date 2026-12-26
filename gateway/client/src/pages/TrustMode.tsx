import { useState, useEffect, useCallback, useId } from 'react';
import { useModalDialog } from '../hooks/useModalDialog.ts';
import { ANCHOR, anchorHref } from '../lib/anchors.ts';
import { settingsPart } from './settings-parts.ts';

export type TrustModeName = 'easy' | 'private';

export interface TrustStatus {
  trustMode: TrustModeName;
  /** The host LAN IP from the sidecar, or null when the node does not know it. */
  lanIp: string | null;
  /** The port that the router opens to the public apps door on the internet. Usually 443. */
  publicAppsPort?: number;
  hasCert: boolean;
  /** The names the stored certificate covers. */
  names: string[];
  notAfter: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  /** In the easy mode, the trusted devices whose app has not passed the CA test. */
  devicesWithoutCa?: string[];
  /** The trusted devices whose road screen last signed in at a Duck DNS name. */
  devicesOnDuckdns?: string[];
  /** The certificate for your apps' public names, `*.<duck>.duckdns.org`. Null outside the easy mode. */
  wildcard?: {
    names: string[];
    notAfter: string | null;
    lastAttemptAt: string | null;
    lastError: string | null;
  } | null;
}

/**
 * The certificate for your apps' public names, `*.<duck>.duckdns.org`: its name and end
 * date, or why it is not there yet, and the last attempt and error. The node gets it after
 * the certificate for your Duck DNS name, and tries again each day. Shown in the easy mode only.
 *
 * @complexity O(n) for n names on the certificate
 */
function AppNamesCertificate({ status, now = new Date() }: { status: TrustStatus; now?: Date }) {
  const wildcard = status.wildcard;

  if (!wildcard) return null;

  const notAfter = wildcard.notAfter ? new Date(wildcard.notAfter) : null;
  const hasCert = notAfter !== null && wildcard.names.length > 0;
  const expired = hasCert && notAfter <= now;
  const firstReady = status.hasCert && !status.lastError;
  let line: string | null = null;

  if (hasCert && !expired) {
    line = `Certificate for your apps' public names, ${wildcard.names.join(' and ')}, valid until ${notAfter.toLocaleDateString()}.`;
  } else if (!hasCert && !wildcard.lastError) {
    line = firstReady
      ? "Getting the certificate for your apps' public names. This takes a minute or two."
      : "Your apps' public names get their certificate when your Duck DNS name has one.";
  }

  return (
    <>
      {line && <p>{line}</p>}
      {expired && (
        <p role="alert">
          The certificate for your apps' public names ran out on {notAfter.toLocaleDateString()}. Browsers show a
          warning on your apps' public names until the node renews it.
        </p>
      )}
      {wildcard.lastAttemptAt && (
        <p>
          <small>Last attempt for your apps' public names: {new Date(wildcard.lastAttemptAt).toLocaleString()}</small>
        </p>
      )}
      {wildcard.lastError && (
        <p role="alert">
          The last attempt for your apps' public names failed: {wildcard.lastError} The node tries again each day.
        </p>
      )}
    </>
  );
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

// The browser test gives up after this long, so a name that leads nowhere fails in time.
const OPEN_TIMEOUT_MS = 8_000;

/**
 * Whether this browser can open the node at this origin: the name leads to the node, and
 * the browser trusts its certificate. A no-cors request fails only when the connection fails.
 *
 * @complexity O(1) plus one HTTPS round-trip
 */
export async function canOpen(origin: string, timeoutMs = OPEN_TIMEOUT_MS): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    await fetch(`${origin}/identity`, { mode: 'no-cors', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Test the admin name in this browser, and explain the router fix when it fails. Some
 * routers refuse a public name that leads to a home address.
 */
function AdminNameTest(props: { adminName: string; location?: PageLocation }) {
  const url = adminNameUrl(props.adminName, props.location);
  const origin = new URL(url).origin;
  const [result, setResult] = useState<'testing' | 'ok' | 'failed'>('testing');

  const run = useCallback(() => {
    setResult('testing');
    void canOpen(origin).then((ok) => setResult(ok ? 'ok' : 'failed'));
  }, [origin]);

  useEffect(run, [run]);

  return (
    <>
      <p>
        Try it: <AdminNameLink adminName={props.adminName} location={props.location} />
      </p>
      {result === 'testing' && <p role="status">Testing this name in this browser…</p>}
      {result === 'ok' && <p role="status">This browser opens it with no warning.</p>}
      {result === 'failed' && (
        <div role="alert">
          <p>This browser could not open it.</p>
          <p>
            Some routers refuse a public name that leads to a home address, to stop an attack called DNS rebinding. In
            your router&apos;s settings, allow duckdns.org, or add the admin name to the router&apos;s own list of
            names. A phone with private DNS turned on may open it anyway. Until then, use the LAN address, or the
            private way.
          </p>
          <button type="button" onClick={run}>
            Test again
          </button>
        </div>
      )}
    </>
  );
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
 * Before you disconnect Duck DNS: the devices whose road screen finds your node by the name.
 * After the disconnect, the name no longer leads to your node, so they can not sign in to
 * learn the new address. Used by the leave-easy warning and the plain disconnect prompt.
 *
 * @complexity O(n) for n devices
 */
export function onTheRoadNotice(devices: string[]): string {
  return `These trusted devices find your node on the road by your Duck DNS name: ${devices.join(', ')}. After you disconnect, the name does not lead to your node. On each one, paste your node's new address on the road screen.`;
}

/**
 * Tell the owner which devices open the node by a Duck DNS name, before a switch to private.
 * The name still leads to the node, but browsers stop trusting it, because only Let's Encrypt
 * signs Duck DNS names.
 *
 * @complexity O(n) for n devices
 */
export function privateDuckdnsNotice(devices: string[]): string {
  return `These trusted devices open your node by your Duck DNS name: ${devices.join(', ')}. In the private way, the name still leads to your node, but browsers do not trust it. On each one, paste your node's IP address on the road screen.`;
}

/**
 * The warning before you leave the easy way, as a modal dialog. Devices then need the personal CA,
 * and a Duck DNS address stops working, so it links to the LAN address and checks that it opens.
 * Used when you switch to private, and when you disconnect Duck DNS.
 *
 * @complexity O(n) for n devices
 */
export function LeaveEasyWarning(props: {
  lanIp: string | null;
  /** The trusted devices whose app has not shown that it trusts the personal CA. */
  devicesWithoutCa?: string[];
  /** The devices whose road screen uses the Duck DNS name. */
  devicesOnDuckdns?: string[];
  /** Disconnect: the name stops leading to the node. Switch: it leads there, but is not trusted. */
  reason?: 'disconnect' | 'switch';
  location?: PageLocation;
  /** Why the node refused the change. Shown in the dialog, where you can read it. */
  error?: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { onCancel } = props;
  const headingId = useId();
  // The focus starts on Cancel, the safe answer.
  const { dialogRef, safeAnswerRef: cancelRef } = useModalDialog();
  const location = props.location ?? window.location;
  const onDuckdns = location.hostname.endsWith(DUCKDNS_SUFFIX);
  const lanOrigin = props.lanIp ? `https://${props.lanIp}${location.port ? `:${location.port}` : ''}` : null;
  // Null while checking, or when there is nothing to check.
  const [lanTrusted, setLanTrusted] = useState<boolean | null>(null);

  useEffect(() => {
    if (!onDuckdns || !lanOrigin) return;

    // Fails when this browser does not trust the certificate at the LAN address.
    void canOpen(lanOrigin).then(setLanTrusted);
  }, [onDuckdns, lanOrigin]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      // Escape cancels. The parent removes the dialog, so the dialog does not close itself.
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      // The browser can still close the dialog itself, on a second Escape. Then tell the parent.
      // A close event can also arrive late, after the dialog opened again: that one means nothing.
      onClose={(event) => {
        if (!event.currentTarget.open) onCancel();
      }}
    >
      <h2 id={headingId}>Before you leave the easy way</h2>
      <p>Each device must install your personal CA to keep trusting your node.</p>
      {props.devicesWithoutCa && props.devicesWithoutCa.length > 0 && (
        <p role="alert">
          These trusted devices have not shown that they trust it: {props.devicesWithoutCa.join(', ')}. Install the CA
          on each one first. A device shows it when its app opens at your node&apos;s LAN address.
        </p>
      )}
      {props.devicesOnDuckdns && props.devicesOnDuckdns.length > 0 && (
        <p role="alert">
          {props.reason === 'switch'
            ? privateDuckdnsNotice(props.devicesOnDuckdns)
            : onTheRoadNotice(props.devicesOnDuckdns)}
        </p>
      )}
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
      {props.error && <p role="alert">{props.error}</p>}
      <p>
        <button type="button" onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>{' '}
        <button type="button" ref={cancelRef} onClick={onCancel}>
          Cancel
        </button>
      </p>
    </dialog>
  );
}

/**
 * The https origin of a name on the public apps door, with the port only when it is not 443.
 * The router may open another port, when another server at home already has 443.
 *
 * @complexity O(1)
 */
export function doorOrigin(host: string, port?: number): string {
  return port && port !== 443 ? `https://${host}:${port}` : `https://${host}`;
}

/**
 * Where to trust each device in the easy way. Your apps' public names let in only your
 * trusted devices, and the device check runs at the bare Duck DNS name, so the device key
 * must live there. Shown in the easy way only.
 *
 * @complexity O(1)
 */
export function AppsDoorNote(props: { domain: string; port?: number }) {
  const trustPage = `${doorOrigin(props.domain, props.port)}/.idk-door/trust`;

  return (
    <>
      <p>Your apps&apos; public names let in only your trusted devices. Trust each device at {props.domain}:</p>
      <ol>
        <li>Here at home, make a code under Trusted devices.</li>
        <li>
          On the phone, scan its QR code. It opens <a href={trustPage}>{trustPage}</a>. Or open an app on the phone,
          which leads there.
        </li>
        <li>Scan the code, rather than send it in a message.</li>
      </ol>
    </>
  );
}

/**
 * The choice of the private way or the easy way, in the "How your devices trust your node"
 * part of Settings. Private: each device installs the personal CA. Easy: the doors also send
 * a Let's Encrypt certificate for the Duck DNS name, so a browser needs no install. Easy
 * needs Duck DNS. Leaving easy shows a warning first.
 *
 * @complexity O(n) for n names on the certificate
 */
export function TrustModeSection(props: {
  status: TrustStatus;
  hasDuckdns: boolean;
  /** The admin name without `.duckdns.org`, when one is set. */
  adminName?: string | null;
  /** The Duck DNS name without `.duckdns.org`, when one is set. */
  duckdnsName?: string | null;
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
      <h3>The private way or the easy way</h3>
      <fieldset>
        <legend>Choose one way</legend>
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

      {!easy && (
        <p>
          In the private way, install your <a href={anchorHref(ANCHOR.personalCa)}>personal CA</a> on each computer and
          phone.
        </p>
      )}
      {!props.hasDuckdns && !easy && (
        <p>
          The easy way needs a Duck DNS name. Set one under{' '}
          <a href={anchorHref(ANCHOR.publicAddress)}>{settingsPart(ANCHOR.publicAddress).title}</a> first.
        </p>
      )}
      {props.hasDuckdns && !easy && !leaving && (
        <p role="note">
          Browsers trust your Duck DNS name only in the easy way, because only Let&apos;s Encrypt signs it.
          Friends&apos; nodes still reach you by it.{' '}
          <button type="button" onClick={() => void choose('easy')}>
            Turn on the easy way
          </button>
        </p>
      )}
      {error && !leaving && <p role="alert">{error}</p>}

      {leaving && (
        <LeaveEasyWarning
          lanIp={status.lanIp}
          devicesWithoutCa={status.devicesWithoutCa}
          devicesOnDuckdns={status.devicesOnDuckdns}
          reason="switch"
          location={props.location}
          error={error}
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
              : null}
          </p>
          {!status.hasCert && (
            <p role="alert">No certificate yet. Browsers show a warning for your Duck DNS name until it arrives.</p>
          )}
          {adminHost && status.hasCert && !adminCovered && !status.lastError && (
            <p>Getting a certificate that also covers {adminHost}. This takes a minute or two.</p>
          )}
          {props.adminName && adminCovered && <AdminNameTest adminName={props.adminName} location={props.location} />}
          {status.lastAttemptAt && (
            <p>
              <small>Last attempt: {new Date(status.lastAttemptAt).toLocaleString()}</small>
            </p>
          )}
          {status.lastError && <p role="alert">The last attempt failed: {status.lastError}</p>}
          <AppNamesCertificate status={status} />
          {props.duckdnsName && (
            <AppsDoorNote domain={`${props.duckdnsName}${DUCKDNS_SUFFIX}`} port={status.publicAppsPort} />
          )}
        </>
      )}
    </section>
  );
}
