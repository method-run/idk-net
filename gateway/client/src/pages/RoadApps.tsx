import { useEffect, useState } from 'react';
import { deviceFetch } from '../lib/device-rpc.ts';

/** One of your apps by its public name, on the public apps door. */
interface RoadApp {
  name: string;
  /** Such as `https://social.alice.duckdns.org/`. The door checks this device before the app opens. */
  url: string;
}

/** What the public apps door gives the road screen: your apps, and the admin page at home. */
interface AppsReply {
  apps: RoadApp[];
  /** The admin page at the admin name, such as `https://alice-admin.duckdns.org/admin/`, or null. */
  adminPage: string | null;
}

const NO_APPS: AppsReply = { apps: [], adminPage: null };

/**
 * Only a https link goes on the screen, so a bad answer can not make a script link.
 *
 * @complexity O(1)
 */
function isHttpsUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('https://');
}

/**
 * Your apps on the road screen at the bare Duck DNS name, each linked at its public name, and
 * a link to the admin page, which opens only at home. The list
 * comes from a signed call once the device is signed in. Used by DeviceView on the public
 * apps door.
 */
export function RoadApps({
  gatewayUrl,
  keyPair,
  connected,
}: {
  gatewayUrl: string;
  keyPair: CryptoKeyPair;
  connected: boolean;
}) {
  const [reply, setReply] = useState<AppsReply | null>(null);

  useEffect(() => {
    if (!connected) return;

    let cancelled = false;

    (async () => {
      try {
        const res = await deviceFetch(gatewayUrl, keyPair, 'GET', '/device-rpc/apps', null);
        const data = res.ok ? ((await res.json()) as AppsReply) : NO_APPS;
        if (!cancelled) setReply(data);
      } catch {
        if (!cancelled) setReply(NO_APPS);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, keyPair, connected]);

  const apps = (reply?.apps ?? []).filter((app) => typeof app.name === 'string' && isHttpsUrl(app.url));
  const adminPage = reply?.adminPage;

  return (
    <>
      <section>
        <h2>Your apps</h2>
        {reply === null && (
          <p>{connected ? 'Loading your apps…' : 'Your apps show here when this phone reaches your node.'}</p>
        )}
        {reply !== null && apps.length === 0 && <p>No apps to open.</p>}
        {apps.length > 0 && (
          <ul>
            {apps.map((app) => (
              <li key={app.name}>
                <a href={app.url}>Open {app.name}</a>
              </li>
            ))}
          </ul>
        )}
      </section>
      {/* The admin name points to the node's home address, so the link works only at home. A test
          from the page would make the browser ask for local network access on each visit. */}
      {isHttpsUrl(adminPage) && (
        <p>
          <a href={adminPage}>At home: open the admin page</a>
        </p>
      )}
    </>
  );
}
