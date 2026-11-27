import { useState, useEffect } from 'react';
import { useTitle } from '../hooks/useTitle.ts';

type ServiceTier = 'first-party' | 'byo' | 'managed';
type ServiceExposure = 'path' | 'dedicated-port';
type ServiceEgress = 'none' | 'peers' | 'internet';

interface Service {
  id: string;
  name: string;
  tier: ServiceTier;
  upstreamUrl: string;
  exposure: ServiceExposure;
  egress: ServiceEgress;
  enabled: boolean;
  createdAt: string;
}

const TIER_LABELS: Record<ServiceTier, string> = {
  'first-party': 'Built in',
  byo: 'Your own app',
  managed: 'Installed by the node',
};

export function Services() {
  const [services, setServices] = useState<Service[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [tier, setTier] = useState<ServiceTier>('byo');
  const [upstreamUrl, setUpstreamUrl] = useState('');
  const [exposure, setExposure] = useState<ServiceExposure>('path');

  useTitle('Services');

  async function fetchServices() {
    try {
      const res = await fetch('/services');

      if (res.ok) {
        setServices(await res.json());
        setError('');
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
    const res = await fetch(`/services/${service.name}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !service.enabled }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not change the service');
      return;
    }

    await fetchServices();
  }

  async function remove(service: Service) {
    if (!window.confirm(`Remove ${service.name}? Its route stops at the next restart of the node.`)) return;

    setError('');
    const res = await fetch(`/services/${service.name}`, { method: 'DELETE' });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not remove the service');
      return;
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
        The services your node offers. A change here takes effect the next time the node restarts.
      </p>

      {error && <p role="alert">{error}</p>}

      {services.length === 0 ? (
        <p>No services yet.</p>
      ) : (
        <ul>
          {services.map((s) => (
            <li key={s.id}>
              <strong>{s.name}</strong>{' '}
              <small>{TIER_LABELS[s.tier]}</small>{' '}
              {!s.enabled && <small>(off)</small>}
              <br />
              <code>{s.upstreamUrl}</code>{' '}
              {s.enabled && s.exposure === 'path' && (
                <a href={`/${s.name}/`} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              )}
              <br />
              <button onClick={() => toggleEnabled(s)}>{s.enabled ? 'Turn off' : 'Turn on'}</button>{' '}
              <button onClick={() => remove(s)}>Remove</button>
            </li>
          ))}
        </ul>
      )}

      <h3>Add a service</h3>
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
            <option value="managed">Installed by the node</option>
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
