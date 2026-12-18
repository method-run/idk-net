import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { useTitle } from '../hooks/useTitle.ts';
import { appsUrl, serviceHost, type SetupInfo } from '../lib/gotosocial-setup.ts';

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
  enabled: boolean;
  createdAt: string;
}

const TIER_LABELS: Record<ServiceTier, string> = {
  'first-party': 'Built in',
  byo: 'Your own app',
  managed: 'Set up by the node',
};

/**
 * The web client that the node added with a GoToSocial app (`<svc>-web`), or null.
 * The Services page shows the two as one app, and turns them on and off together.
 *
 * @complexity O(n) in the number of services
 */
function webClientOf(service: Service, services: Service[]): Service | null {
  if (service.app !== 'gotosocial') return null;

  return services.find((s) => s.app === 'phanpy' && s.name === `${service.name}-web`) ?? null;
}

/**
 * Whether a service is a web client shown inside its GoToSocial app's row.
 *
 * @complexity O(n) in the number of services
 */
function isPairedWebClient(service: Service, services: Service[]): boolean {
  return services.some((s) => webClientOf(s, services)?.id === service.id);
}

export function Services() {
  const [services, setServices] = useState<Service[]>([]);
  const [error, setError] = useState('');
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
        setError('');

        if (list.some((s) => s.exposure === 'host')) {
          const info = await fetch('/services/setup-info');

          if (info.ok) setSetupInfo(await info.json());
        }
      } else {
        setError('Could not load services');
      }
    } catch {
      setError('Could not load services');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchServices();
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const res = await fetch('/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), tier, upstreamUrl: upstreamUrl.trim(), exposure }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not add the service');
      return;
    }

    setName('');
    setUpstreamUrl('');
    await fetchServices();
  }

  async function toggleEnabled(service: Service) {
    setError('');

    // GoToSocial and its web client go on and off together.
    const client = webClientOf(service, services);
    const enabled = !service.enabled;

    for (const name of client ? [service.name, client.name] : [service.name]) {
      const res = await fetch(`/services/${name}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || `Could not change ${name}`);
        break;
      }
    }

    await fetchServices();
  }

  async function remove(service: Service) {
    // The node removes GoToSocial and its web client together.
    const isGoToSocial = service.app === 'gotosocial';
    const message = isGoToSocial
      ? `Remove ${service.name} and its web client? The node stops sending their names at once. The containers and the app's data stay: the remove command on its setup page deletes them.`
      : service.exposure === 'host'
        ? `Remove ${service.name}? The node stops sending its name at once.`
        : `Remove ${service.name}? Its route stops at the next restart of the node.`;

    if (!window.confirm(message)) return;

    setError('');

    const url = isGoToSocial ? `/services/apps/gotosocial/${service.name}` : `/services/${service.name}`;
    const res = await fetch(url, { method: 'DELETE' });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not remove the service');
    }

    await fetchServices();
  }

  if (loading) {
    return (
      <>
        <h2>Services</h2>
        <p role="status">Loading…</p>
      </>
    );
  }

  return (
    <>
      <h2>Services</h2>

      <p>
        The services your node offers. A change to a service at a path takes effect the next time the node restarts. An
        app reached by name, such as GoToSocial, works at once.
      </p>

      {error && <p role="alert">{error}</p>}

      {services.length === 0 ? (
        <p>No services yet.</p>
      ) : (
        <ul>
          {services
            .filter((s) => !isPairedWebClient(s, services))
            .map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong> <small>{TIER_LABELS[s.tier]}</small> {!s.enabled && <small>(off)</small>}
                <br />
                <code>{s.upstreamUrl}</code>{' '}
                {s.enabled && s.exposure === 'path' && (
                  <a href={`/${s.name}/`} target="_blank" rel="noopener noreferrer">
                    Open
                  </a>
                )}
                {s.enabled && s.exposure === 'host' && setupInfo?.hashDomain && (
                  <a
                    href={appsUrl(serviceHost(s.name, setupInfo.hashDomain), setupInfo.appsPort)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open
                  </a>
                )}{' '}
                {s.app === 'gotosocial' && (
                  <Link to="/services/$name/setup" params={{ name: s.name }}>
                    Setup
                  </Link>
                )}
                {s.enabled && setupInfo?.hashDomain && webClientOf(s, services) && (
                  <>
                    <br />
                    Web client:{' '}
                    <a
                      href={appsUrl(
                        serviceHost(webClientOf(s, services)!.name, setupInfo.hashDomain),
                        setupInfo.appsPort,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open
                    </a>
                  </>
                )}
                <br />
                <button onClick={() => toggleEnabled(s)}>{s.enabled ? 'Turn off' : 'Turn on'}</button>{' '}
                <button onClick={() => remove(s)}>Remove</button>
              </li>
            ))}
        </ul>
      )}

      <h3>Add a service</h3>
      <ul>
        <li>
          <Link to="/services/add/gotosocial">GoToSocial</Link>: a small social app, with a web client to read and post.
        </li>
      </ul>

      <h4>Your own app</h4>
      <p>An app that you already run on your node&apos;s network.</p>
      <form onSubmit={handleAdd}>
        <div>
          <label htmlFor="svc-name">Name</label>
          <input
            id="svc-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="gotosocial"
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
            placeholder="http://gotosocial:8080"
            required
          />
        </div>
        <div>
          <label htmlFor="svc-exposure">Reach it at</label>
          <select id="svc-exposure" value={exposure} onChange={(e) => setExposure(e.target.value as ServiceExposure)}>
            <option value="path">A path (/name/)</option>
            <option value="dedicated-port">A port of its own</option>
          </select>
        </div>
        <button type="submit">Add</button>
      </form>
    </>
  );
}
