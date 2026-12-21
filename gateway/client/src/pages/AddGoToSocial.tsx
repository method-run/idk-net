import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTitle } from '../hooks/useTitle.ts';
import { serviceHost, type SetupInfo } from '../lib/gotosocial-setup.ts';
import { ServicesBreadcrumb } from './ServicesBreadcrumb.tsx';

const SUGGESTED_NAME = 'social';

/**
 * Add GoToSocial: you pick the service name, which becomes part of the app's permanent
 * name. Saving adds the app and its web client, then opens the app's setup page.
 */
export function AddGoToSocial() {
  const navigate = useNavigate();
  const [name, setName] = useState(SUGGESTED_NAME);
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useTitle('Add GoToSocial');

  useEffect(() => {
    fetch('/services/setup-info')
      .then((res) => (res.ok ? res.json() : null))
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);

    try {
      const res = await fetch('/services/apps/gotosocial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Could not add GoToSocial.');
        return;
      }

      await navigate({ to: '/services/$name/setup', params: { name: name.trim() } });
    } catch {
      setError('Could not reach your node.');
    } finally {
      setSaving(false);
    }
  }

  const trimmed = name.trim() || SUGGESTED_NAME;

  return (
    <>
      <ServicesBreadcrumb current="Add GoToSocial" />

      <h1>Add GoToSocial</h1>

      <p>
        GoToSocial is a small social app. You read and post with Phanpy, a web client that your node serves next to it.
      </p>
      <p>First you choose a name, here. Then the next page gives you the commands to start the app.</p>

      {error && <p role="alert">{error}</p>}

      <form onSubmit={handleSave}>
        <div>
          <label htmlFor="gts-name">Service name</label>
          <input
            id="gts-name"
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            aria-describedby="gts-name-rule"
            required
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <p id="gts-name-rule">
            Use lower-case letters, digits, and hyphens, up to 27 characters. Start with a letter, and do not end with a
            hyphen.
          </p>
        </div>

        {info?.hashDomain && (
          <p>
            The app&apos;s name will be <strong>{serviceHost(trimmed, info.hashDomain)}</strong>. This name is
            permanent: it is in every post and in your handle, and it can not change later.
          </p>
        )}

        {info && !info.appsNetwork && (
          <p role="alert">This node has no apps network. Update the node, then try again.</p>
        )}

        <p>
          <button type="submit" disabled={saving || !info?.appsNetwork}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </p>
      </form>
    </>
  );
}
