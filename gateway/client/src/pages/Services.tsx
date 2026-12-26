import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { useTitle } from '../hooks/useTitle.ts';
import { appsUrl, serviceHost, type SetupInfo } from '../lib/gotosocial-setup.ts';
import { rowLabel } from '../lib/row-label.ts';
import { PageLoading } from './PageLoading.tsx';

type ServiceTier = 'first-party' | 'byo' | 'managed';
type ServiceExposure = 'path' | 'dedicated-port' | 'host';
type ServiceEgress = 'none' | 'peers' | 'internet';

interface Service {
  id: string;
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure: ServiceExposure;
  egress: ServiceEgress;
  /** The app that a setup page added, such as 'gotosocial', or null. */
  app?: string | null;
  /** The service this one belongs to, such as the GoToSocial app for its web client, or null. */
  partOf?: string | null;
  /** From the node: friends' nodes reach this service when it is on. */
  openToFriends?: boolean;
  /** From the node: the first path segments that friends' nodes can not reach, such as `api`. */
  friendRefusedPaths?: string[];
  enabled: boolean;
  /** From the node: the app's public name in the easy way, such as `notes.alice.duckdns.org`, or null. */
  publicHost?: string | null;
  createdAt: string;
}

const TIER_LABELS: Record<ServiceTier, string> = {
  'first-party': 'Built in',
  byo: 'Your own app',
  managed: 'Set up by the node',
};

/**
 * Each app's web client, keyed by the app's id. The node records which app a web client
 * belongs to (`partOf`). The Services page shows the two as one app, and turns them on
 * and off together.
 *
 * @complexity O(n) in the number of services
 */
function webClientsByApp(services: Service[]): Map<string, Service> {
  const byName = new Map(services.map((s) => [s.name, s]));
  const pairs = new Map<string, Service>();

  for (const s of services) {
    const app = s.partOf ? byName.get(s.partOf) : undefined;

    if (app) pairs.set(app.id, s);
  }

  return pairs;
}

/**
 * The "Web client" line in a GoToSocial app's row. Shows "(off)" if the client is off and the app is on.
 *
 * @complexity O(1)
 */
function WebClientLink({ client, appOn, setupInfo }: { client: Service; appOn: boolean; setupInfo: SetupInfo | null }) {
  if (!appOn || !setupInfo?.hashDomain) return null;

  return (
    <>
      <br />
      Web client:{' '}
      {client.enabled ? (
        <a
          href={appsUrl(serviceHost(client.name, setupInfo.hashDomain), setupInfo.appsPort)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open
        </a>
      ) : (
        <small>(off)</small>
      )}
    </>
  );
}

/**
 * The line that tells which paths of a service friends can not reach. The node says if
 * friends reach the service and gives the list; this page only shows them. You can not
 * change the list here yet.
 *
 * @complexity O(n) in the length of the list
 */
function FriendPathsLine({ service }: { service: Service }) {
  if (!service.openToFriends || !service.friendRefusedPaths) return null;

  const who = service.enabled ? 'Friends' : 'When it is on, friends';
  const what =
    service.friendRefusedPaths.length === 0
      ? 'can reach every path. The app checks its own pages.'
      : `can not reach: ${service.friendRefusedPaths.map((p) => `/${p}`).join(', ')}`;

  return (
    <>
      <br />
      <small>
        {who} {what}
      </small>
    </>
  );
}

/**
 * The ids that name the links and buttons in a service's row, so a screen reader says
 * "Remove photos".
 *
 * @complexity O(1)
 */
function serviceRow(service: Service) {
  return rowLabel('service', service.id);
}

export function Services() {
  const [services, setServices] = useState<Service[]>([]);
  const [error, setError] = useState('');
  // Shown next to Add, so the reason is in view where you clicked.
  const [addError, setAddError] = useState('');
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [tier, setTier] = useState<ServiceTier>('byo');
  const [upstreamUrl, setUpstreamUrl] = useState('');
  const [exposure, setExposure] = useState<ServiceExposure>('path');
  // Needed only for the links to services reached by name.
  const [setupInfo, setSetupInfo] = useState<SetupInfo | null>(null);

  useTitle('Services');

  async function fetchServices() {
    try {
      const res = await fetch('/services');

      if (res.ok) {
        const list: Service[] = await res.json();
        setServices(list);

        if (list.some((s) => s.exposure === 'host')) {
          const info = await fetch('/services/setup-info');

          if (info.ok) setSetupInfo(await info.json());
        }
      } else {
        setError('Could not load your services.');
      }
    } catch {
      setError('Could not load your services.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchServices();
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAddError('');

    const res = await fetch('/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), tier, upstreamUrl: upstreamUrl.trim(), exposure }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setAddError(data.error || 'Could not add the service.');
      return;
    }

    setName('');
    setUpstreamUrl('');
    await fetchServices();
  }

  async function toggleEnabled(service: Service) {
    setError('');

    // GoToSocial and its web client go on and off together.
    const client = webClientsByApp(services).get(service.id);
    const enabled = !service.enabled;
    const verb = enabled ? 'on' : 'off';

    for (const target of client ? [service, client] : [service]) {
      const res = await fetch(`/services/${target.name}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const what = target === client ? `the web client of ${service.name}` : target.name;
        setError(data.error || `Could not turn ${what} ${verb}.`);
        break;
      }
    }

    await fetchServices();
  }

  async function remove(service: Service) {
    // The node removes GoToSocial and its web client together.
    const isGoToSocial = service.app === 'gotosocial';
    const message = isGoToSocial
      ? `Remove ${service.name} and its web client? The node stops sending their names at once. The containers and the app's data stay. Run the remove and hosts clean-up commands on its setup page first, because the setup page goes away with the app.`
      : service.exposure === 'host'
        ? `Remove ${service.name}? The node stops sending its name at once.`
        : `Remove ${service.name}? Its route stops at the next restart of the node.`;

    if (!window.confirm(message)) return;

    setError('');

    const url = isGoToSocial ? `/services/apps/gotosocial/${service.name}` : `/services/${service.name}`;
    const res = await fetch(url, { method: 'DELETE' });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not remove the service.');
    }

    await fetchServices();
  }

  const webClients = webClientsByApp(services);
  const pairedIds = new Set([...webClients.values()].map((c) => c.id));

  if (loading) return <PageLoading title="Services" />;

  return (
    <>
      <h1>Services</h1>

      {error && <p role="alert">{error}</p>}

      <section>
        <h2>Your services</h2>
        <p>
          The services your node offers. A change to a service at a path takes effect the next time the node restarts.
          An app reached by name, such as GoToSocial, works at once.
        </p>
        {services.length === 0 ? (
          <p>No services yet.</p>
        ) : (
          <ul>
            {services
              .filter((s) => !pairedIds.has(s.id))
              .map((s) => (
                <li key={s.id}>
                  <strong id={serviceRow(s).nameId}>{s.name}</strong> <small>{TIER_LABELS[s.tier]}</small>{' '}
                  {!s.enabled && <small>(off)</small>}
                  <br />
                  <code>{s.upstreamUrl}</code>{' '}
                  {s.publicHost && (
                    <>
                      <small>Public name: {s.publicHost}</small>{' '}
                    </>
                  )}
                  {s.enabled && s.exposure === 'path' && (
                    <a
                      href={`/${s.name}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      {...serviceRow(s).control('open')}
                    >
                      Open
                    </a>
                  )}
                  {s.enabled && s.exposure === 'host' && setupInfo && (s.publicHost || setupInfo.hashDomain) && (
                    <a
                      // A public name opens on the public apps door, at the port the router opens for it.
                      href={
                        s.publicHost
                          ? appsUrl(s.publicHost, setupInfo.publicAppsPort ?? null)
                          : appsUrl(serviceHost(s.name, setupInfo.hashDomain!), setupInfo.appsPort)
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      {...serviceRow(s).control('open')}
                    >
                      Open
                    </a>
                  )}{' '}
                  {s.app === 'gotosocial' && (
                    <Link to="/services/$name/setup" params={{ name: s.name }} {...serviceRow(s).control('setup')}>
                      Set up and back up
                    </Link>
                  )}
                  {webClients.get(s.id) && (
                    <WebClientLink client={webClients.get(s.id)!} appOn={s.enabled} setupInfo={setupInfo} />
                  )}
                  <FriendPathsLine service={s} />
                  <br />
                  <button type="button" {...serviceRow(s).control('turn')} onClick={() => toggleEnabled(s)}>
                    {s.enabled ? 'Turn off' : 'Turn on'}
                  </button>{' '}
                  <button type="button" {...serviceRow(s).control('remove')} onClick={() => remove(s)}>
                    Remove
                  </button>
                </li>
              ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Add a service</h2>
        <p>Choose an app. Its page gives you each step.</p>
        <ul>
          <li>
            <Link to="/services/add/gotosocial">GoToSocial</Link>: a small social app, with a web client to read and
            post.
          </li>
        </ul>

        <details>
          <summary>Add an app that you already run</summary>
          <p>For an app that you already run on your node&apos;s network. Your node sends its visitors to the app.</p>
          <form onSubmit={handleAdd}>
            <div>
              <label htmlFor="svc-name">Name</label>
              <input
                id="svc-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="photos"
                required
              />
            </div>
            <div>
              <label htmlFor="svc-tier">Kind</label>
              <select id="svc-tier" value={tier} onChange={(e) => setTier(e.target.value as ServiceTier)}>
                <option value="byo">Your own app</option>
                <option value="managed">Set up by the node</option>
                <option value="first-party">Built in</option>
              </select>
            </div>
            <div>
              <label htmlFor="svc-upstream">Address inside your network</label>
              <input
                id="svc-upstream"
                value={upstreamUrl}
                onChange={(e) => setUpstreamUrl(e.target.value)}
                placeholder="http://photos:8080"
                required
              />
            </div>
            <div>
              <label htmlFor="svc-exposure">Reach it at</label>
              <select
                id="svc-exposure"
                value={exposure}
                onChange={(e) => setExposure(e.target.value as ServiceExposure)}
                aria-describedby={exposure === 'host' ? 'svc-exposure-note' : undefined}
              >
                <option value="path">A path (/name/)</option>
                <option value="dedicated-port">A port of its own</option>
                <option value="host">A name of its own</option>
              </select>
              {exposure === 'host' && (
                <p id="svc-exposure-note">
                  <small>
                    In the private way, the app opens at its name under your node&apos;s .idknet name. In the easy way,
                    it opens at its name under your Duck DNS name. The app keeps that name.
                  </small>
                </p>
              )}
            </div>
            <p>
              <button type="submit">Add</button>
            </p>
            {addError && <p role="alert">{addError}</p>}
          </form>
        </details>
      </section>
    </>
  );
}
