import { useState } from 'react';
import { setGatewayUrl } from '../lib/gateway-url.ts';
import { ANCHOR, anchorHref } from '../lib/anchors.ts';
import { LeaveEasyWarning, AdminNameLink, canOpen, onTheRoadNotice, type TrustStatus } from './TrustMode.tsx';
import { settingsPart } from './settings-parts.ts';
import type { DuckdnsStatus, Identity } from './settings-types.ts';

// The port of the public door in a Docker install: IDK_HTTPS_PORT in docker-compose.yml.
// The page can not ask the node for it, so the router help uses the default.
const NODE_LISTEN_PORT = 8443;
// The doors for the home network only: IDK_ADMIN_HTTPS_PORT and IDK_APPS_HTTPS_PORT.
const ADMIN_PORT = 8444;
const APPS_PORT = 443;
// The port that a URL with no port uses.
const DEFAULT_HTTPS_PORT = 443;
const DEFAULT_HTTP_PORT = 80;
// How often the node checks its public IP: CONNECTIVITY_REFRESH_MS on the server.
const CHECK_MINUTES = 5;

// The names in the address that a node has before its owner sets one.
const PLACEHOLDER_HOSTS = ['localhost', '127.0.0.1', 'host.docker.internal'];

/**
 * Whether the public address is the one a new node starts with, which works only on the
 * node's own computer. The Public address part then says that the address is not set yet,
 * and opens the router steps.
 *
 * @complexity O(n) in the address length
 */
function isPlaceholderAddress(url: string): boolean {
  try {
    return PLACEHOLDER_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

// The node refuses a home-network address, because friends refuse it. The node says why,
// with this text. The page says it before the save only for a plain home-network IPv4.
const HOME_NETWORK_ADDRESS_ERROR =
  'Friends can not use a home-network address. Use your public IP or a name that points to it.';
// The IPv4 ranges of a home network or of the computer itself: 10/8, 127/8, 169.254/16,
// 172.16/12, and 192.168/16. The node checks more, such as IPv6 and .local names.
const HOME_NETWORK_IPV4 = /^(?:10|127)\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\.|^192\.168\./;

/**
 * Whether the typed IP is plainly on a home network, so the page can say so before the save.
 * The node has the full rule. Used by Save address.
 *
 * @complexity O(n) in the address length
 */
function isHomeNetworkIp(host: string): boolean {
  return host === 'localhost' || (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && HOME_NETWORK_IPV4.test(host));
}

/**
 * Split the saved address into the field values: the IP or name, and the port.
 *
 * @complexity O(n) in the address length
 */
function parseNodeUrl(url: string | null): { host: string; port: string } {
  if (!url) return { host: '', port: String(NODE_LISTEN_PORT) };

  try {
    const u = new URL(url);
    const defaultPort = u.protocol === 'https:' ? DEFAULT_HTTPS_PORT : DEFAULT_HTTP_PORT;
    return { host: u.hostname, port: u.port || String(defaultPort) };
  } catch {
    return { host: '', port: String(NODE_LISTEN_PORT) };
  }
}

/**
 * Ask your node for its public IPv4. The node asks, not the browser, because the
 * browser's address can differ: a phone may go out through iCloud Private Relay or a VPN.
 * Used by the Detect button.
 *
 * @complexity O(1) network round trip
 */
async function detectPublicIp(): Promise<string> {
  const res = await fetch('/identity/public-ip/detect', { method: 'POST' });
  const body = (await res.json().catch(() => null)) as { ip?: string; error?: string } | null;

  if (!res.ok || !body?.ip) throw new Error(body?.error ?? 'Your node could not find its public address');

  return body.ip;
}

/**
 * The Public address part of Settings: the way to your home (a Duck DNS name, or a public IP
 * or name), and the port, with the router steps. Saving also updates this device's home
 * address. Settings loads the identity and the Duck DNS status, because the trust part needs
 * them too.
 *
 * @complexity O(1), plus one network round trip for each save
 */
export function PublicAddressSection(props: {
  identity: Identity;
  /** Called with the identity that the node gives after a save. */
  onIdentity: (identity: Identity) => void;
  /** Null when Duck DNS is not set up. */
  duckdnsStatus: DuckdnsStatus | null;
  /** Called after a save or a disconnect of Duck DNS. */
  onDuckdnsStatus: (status: DuckdnsStatus | null) => void;
  /** Null until it loads. Disconnect Duck DNS warns first in the easy way. */
  trustStatus: TrustStatus | null;
  /** Called after a disconnect of Duck DNS, which changes the trust status. */
  onTrustChange: () => void;
}) {
  const { identity, duckdnsStatus, trustStatus } = props;
  const parsed = parseNodeUrl(identity.contactCard.endpoints[0] ?? identity.nodeUrl);
  const [mode, setMode] = useState<'duckdns' | 'static'>(duckdnsStatus ? 'duckdns' : 'static');
  const [duckdnsHostname, setDuckdnsHostname] = useState(duckdnsStatus?.hostname ?? '');
  const [duckdnsAdminHostname, setDuckdnsAdminHostname] = useState(duckdnsStatus?.admin?.hostname ?? '');
  const [duckdnsToken, setDuckdnsToken] = useState('');
  const [staticIp, setStaticIp] = useState(parsed.host);
  const [port, setPort] = useState(parsed.port);
  const [detecting, setDetecting] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  // Shown next to Save address, so the reason is in view where you clicked.
  const [hostError, setHostError] = useState('');
  // A save gave the node a new certificate, and this browser no longer accepts it.
  const [newCertificate, setNewCertificate] = useState(false);

  // Live preview of the address
  const previewUrl = staticIp ? `https://${staticIp}:${port}` : '';
  const publicAddress = identity.contactCard.endpoints[0] ?? null;
  const placeholder = publicAddress !== null && isPlaceholderAddress(publicAddress);

  async function handleDetect() {
    setDetecting(true);
    setHostError('');

    try {
      setStaticIp(await detectPublicIp());
    } catch (err) {
      setHostError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetecting(false);
    }
  }

  async function handleSaveHost() {
    setHostError('');

    if (mode === 'duckdns') {
      // With Duck DNS set up, an empty token keeps the stored one.
      if (!duckdnsHostname.trim() || (!duckdnsStatus && !duckdnsToken.trim())) {
        setHostError('Type the Duck DNS name and the token.');
        return;
      }

      const res = await fetch('/identity/duckdns', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostname: duckdnsHostname.trim(),
          adminHostname: duckdnsAdminHostname.trim() || null,
          token: duckdnsToken.trim() || undefined,
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setHostError(body?.error ?? 'Could not save the Duck DNS name.');
        return;
      }

      setDuckdnsToken('');
      props.onDuckdnsStatus(await res.json());
    }

    if (mode === 'static' && previewUrl) {
      if (isHomeNetworkIp(staticIp.trim())) {
        setHostError(HOME_NETWORK_ADDRESS_ERROR);
        return;
      }

      const res = await fetch('/identity/node-url', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeUrl: previewUrl }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setHostError(body?.error ?? 'Could not save the address.');
        return;
      }
    }

    await afterAddressChange();
  }

  // A saved address can give the node a new certificate. A browser that clicked past the
  // warning accepted only the old one, so its next call fails. Check, and say how to get back.
  async function afterAddressChange() {
    try {
      await rememberHomeAddress();
    } catch {
      // The check below tells why.
    }

    if (!(await canOpen(window.location.origin))) setNewCertificate(true);
  }

  // Copy the node's public address into this browser's home address, so a trusted
  // device that leaves home finds the node at the new address. The copy never flows
  // back: a device away from home changes only its own copy.
  async function rememberHomeAddress() {
    const fresh = (await fetch('/identity').then((r) => r.json())) as Identity;
    props.onIdentity(fresh);
    const endpoint = fresh.contactCard.endpoints[0];

    if (endpoint) await setGatewayUrl(endpoint);
  }

  // In the easy way, disconnecting also leaves it, so the same warning as for private comes first.
  async function handleDisconnectDuckdns() {
    if (trustStatus?.trustMode === 'easy') {
      setConfirmingDisconnect(true);
      return;
    }

    const onTheRoad = trustStatus?.devicesOnDuckdns?.length
      ? `\n\n${onTheRoadNotice(trustStatus.devicesOnDuckdns)}`
      : '';

    if (!window.confirm(`Disconnect Duck DNS? To use it again, you type the name and the token again.${onTheRoad}`))
      return;

    await disconnectDuckdns();
  }

  async function disconnectDuckdns() {
    await fetch('/identity/duckdns', { method: 'DELETE' });
    setConfirmingDisconnect(false);
    props.onDuckdnsStatus(null);
    setDuckdnsHostname('');
    setDuckdnsAdminHostname('');
    setMode('static');
    props.onTrustChange();
    await afterAddressChange();
  }

  return (
    <section id={ANCHOR.publicAddress}>
      <h2>{settingsPart(ANCHOR.publicAddress).title}</h2>
      <p>
        Friends&apos; nodes reach your node at this address. Your own phone uses it too, when you are away from home.
        The address is in your code, so set it before you make friends.
      </p>
      <dl>
        <dt>Public address now</dt>
        <dd>
          {publicAddress ? <code>{publicAddress}</code> : <em>Not set</em>}
          {placeholder && (
            <>
              <br />
              <small>
                This is a placeholder. It works only on the node&apos;s own computer. Set your public address below.
              </small>
            </>
          )}
        </dd>
      </dl>
      <p>
        The address has two parts. The first part leads to your home: a Duck DNS name, or your public IP or a name. The
        second part is a port on your router.
      </p>
      <p>
        Your node checks its public IP address every {CHECK_MINUTES} minutes, with a Duck DNS name or without one. It
        asks public &quot;what is my IP&quot; services: ipify, icanhazip, and ifconfig.me.
      </p>

      <fieldset>
        <legend>The way to your home</legend>
        <label>
          <input
            type="radio"
            name="addr-mode"
            checked={mode === 'duckdns'}
            onChange={() => setMode('duckdns')}
            aria-describedby="addr-duckdns-help"
          />
          Duck DNS name
        </label>
        <p id="addr-duckdns-help">
          <small>
            A free name from an outside service, such as alice.duckdns.org. The name stays the same when your IP address
            changes. You need it for the easy way to trust your node.
          </small>
        </p>
        <label>
          <input
            type="radio"
            name="addr-mode"
            checked={mode === 'static'}
            onChange={() => setMode('static')}
            aria-describedby="addr-ip-help"
          />
          Public IP or name
        </label>
        <p id="addr-ip-help">
          <small>
            No account to make. Type your public IP address, or a name that leads to your node, such as a tunnel name or
            a .onion name. When your public IP changes, your node saves the new one and sends it to your friends&apos;
            nodes. It also tells you, if you set up <a href={anchorHref(ANCHOR.alerts)}>alerts</a>. Your node does this
            only when the saved address is an IPv4 address and Duck DNS is not set up. You change a name yourself.
          </small>
        </p>
      </fieldset>

      {mode === 'duckdns' && (
        <fieldset>
          <legend>Duck DNS</legend>
          <ol>
            <li>
              On{' '}
              <a href="https://www.duckdns.org/" target="_blank" rel="noopener noreferrer">
                duckdns.org
              </a>
              , sign in and add a name for your node, such as alice.
            </li>
            <li>Copy your token from the top of that page.</li>
            <li>Type the name and the token here.</li>
          </ol>
          <label htmlFor="dd-host">Duck DNS name</label>
          <input id="dd-host" value={duckdnsHostname} onChange={(e) => setDuckdnsHostname(e.target.value)} />{' '}
          <small>.duckdns.org</small>
          {duckdnsStatus && <PublicNameStatus status={duckdnsStatus} />}
          <label htmlFor="dd-token">Duck DNS token</label>
          <input
            id="dd-token"
            type="password"
            value={duckdnsToken}
            onChange={(e) => setDuckdnsToken(e.target.value)}
            placeholder={duckdnsStatus ? 'Enter to change' : 'paste your token'}
            autoComplete="off"
          />
          {/* Open when an admin name is saved. The saved state decides, so typing never closes it. */}
          <details open={Boolean(duckdnsStatus?.admin)}>
            <summary>A second name, to open this dashboard at home</summary>
            <p>
              <small>
                A second Duck DNS name, with the same token, such as alice-admin. Add it on the Duck DNS page first.
                Your node keeps it at its LAN address. Use it to open this dashboard at home. It works only in the easy
                way, where one certificate covers both names.
              </small>
            </p>
            <label htmlFor="dd-admin">Admin name (optional)</label>
            <input
              id="dd-admin"
              value={duckdnsAdminHostname}
              onChange={(e) => setDuckdnsAdminHostname(e.target.value)}
            />{' '}
            <small>.duckdns.org</small>
            {duckdnsStatus?.admin && <AdminNameStatus admin={duckdnsStatus.admin} />}
          </details>
        </fieldset>
      )}

      {mode === 'static' && (
        <fieldset>
          <legend>Public IP or name</legend>
          <label htmlFor="static-ip">Public IP or name</label>
          <input
            id="static-ip"
            value={staticIp}
            onChange={(e) => setStaticIp(e.target.value)}
            aria-describedby="static-ip-help"
          />{' '}
          <button type="button" onClick={handleDetect} disabled={detecting}>
            {detecting ? 'Detecting…' : 'Detect'}
          </button>
          <p id="static-ip-help">
            <small>Choose Detect, and your node finds its public IP address.</small>
          </p>
        </fieldset>
      )}

      <fieldset>
        <legend>Port</legend>
        {mode === 'static' ? (
          <>
            <label htmlFor="port">Port</label>
            <input
              id="port"
              type="number"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              min={1}
              max={65535}
              aria-describedby="port-help"
            />
          </>
        ) : (
          <p>
            With a Duck DNS name, your node sets the port. The port is usually {NODE_LISTEN_PORT}. After you save, you
            see it in the public address above.
          </p>
        )}
        <p id="port-help">
          Friends connect to this port on your router. Your router sends it on to the port that your node listens on,
          which can have a different number.
          {mode === 'static' && ' A change here does not change the node’s port.'}
        </p>
        <RouterHelp open={placeholder} />
      </fieldset>

      {mode === 'static' && (
        <p>
          <label htmlFor="host-preview">Friends reach you at</label>
          <output id="host-preview">{previewUrl || '—'}</output>
        </p>
      )}

      <p>
        <button type="button" onClick={handleSaveHost}>
          Save address
        </button>
      </p>
      {hostError && <p role="alert">{hostError}</p>}
      <p>
        <small>
          Saving also updates the home address of this device, for when you take it away from home. Saving can give your
          node a new certificate. If this browser warned you about your node, reload the page after you save, and accept
          the warning again.
        </small>
      </p>
      {newCertificate && (
        <div role="alert">
          <p>Your node has a new certificate. Reload this page, and accept the browser&apos;s warning again.</p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      )}

      {/* The button stays while the warning is open, so the focus can go back to it. */}
      {mode === 'duckdns' && duckdnsStatus && (
        <p>
          To stop using Duck DNS, disconnect it. Then set a public IP address here, and save.{' '}
          <button type="button" onClick={handleDisconnectDuckdns}>
            Disconnect Duck DNS
          </button>
        </p>
      )}
      {mode === 'duckdns' && confirmingDisconnect && (
        <LeaveEasyWarning
          lanIp={trustStatus?.lanIp ?? null}
          devicesWithoutCa={trustStatus?.devicesWithoutCa}
          devicesOnDuckdns={trustStatus?.devicesOnDuckdns}
          confirmLabel="Disconnect Duck DNS"
          onConfirm={disconnectDuckdns}
          onCancel={() => setConfirmingDisconnect(false)}
        />
      )}
    </section>
  );
}

/**
 * Whether the Duck DNS name follows your public IP, or why the last update failed.
 *
 * @complexity O(1)
 */
function PublicNameStatus({ status }: { status: DuckdnsStatus }) {
  const name = `${status.hostname}.duckdns.org`;

  if (status.lastError) {
    return (
      <p role="alert">
        <small>
          {name}: {status.lastError}
        </small>
      </p>
    );
  }

  return (
    <p>
      <small>
        {status.lastSuccessAt
          ? `${name} points at your public IP. Last update: ${new Date(status.lastSuccessAt).toLocaleString()}.`
          : `${name} gets your public IP at the next check.`}
      </small>
    </p>
  );
}

/**
 * Where the admin name points now, or why the last update failed.
 *
 * @complexity O(1)
 */
function AdminNameStatus({ admin }: { admin: NonNullable<DuckdnsStatus['admin']> }) {
  if (admin.lastError) {
    return (
      <p role="alert">
        <small>
          {admin.hostname}.duckdns.org: {admin.lastError}
        </small>
      </p>
    );
  }

  return (
    <p>
      <small>
        {admin.ip
          ? `${admin.hostname}.duckdns.org points at ${admin.ip}.`
          : `${admin.hostname}.duckdns.org gets your LAN address at the next check.`}{' '}
        Open it: <AdminNameLink adminName={admin.hostname} />
      </small>
    </p>
  );
}

/**
 * What to do on the router, so that the port in the public address leads to the node.
 * The port that friends use is the router's port. It can differ from the port that the
 * node listens on. Used in the Port part of Public address.
 *
 * @complexity O(1)
 */
function RouterHelp({
  /** Open at first, while the public address is still the placeholder. */
  open,
}: {
  open: boolean;
}) {
  return (
    <details open={open}>
      <summary>Set up your router</summary>
      <p>On your router, forward the port in your public address to the computer that runs your node.</p>
      <ol>
        <li>
          Give that computer a fixed address on your home network. Routers call this a DHCP reservation. Without it, the
          rule can point at the wrong computer later.
        </li>
        <li>
          Add a port forwarding rule for TCP. The outside port is the port in your public address. The inside port is{' '}
          {NODE_LISTEN_PORT}, the port that your node listens on. If you set <code>IDK_HTTPS_PORT</code> in the{' '}
          <code>.env</code> file, use that port.
        </li>
        <li>
          Never forward ports {ADMIN_PORT} and {APPS_PORT}. They open this dashboard and your apps, and they are for
          your home network only.
        </li>
      </ol>
    </details>
  );
}

// Implementation details exposed for unit testing
export const _test = { isHomeNetworkIp, isPlaceholderAddress, parseNodeUrl };
