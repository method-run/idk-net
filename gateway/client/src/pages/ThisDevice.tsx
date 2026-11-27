import { useState, useEffect } from 'react';
import { getGatewayUrl, setGatewayUrl } from '../lib/gateway-url.ts';

/**
 * A per-install setting: the gateway URL this app sends device requests to. When
 * your home IP changes, you paste the new address here, and the install keeps
 * working with no new enrollment. Stored in IndexedDB on this device, not on the node.
 *
 * Defaults to the node's public address, because device RPC lives on the peer door,
 * not on the admin address the app is usually installed from.
 */
export function ThisDevice({ defaultUrl }: { defaultUrl: string }) {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getGatewayUrl().then((stored) => {
      setUrl(stored ?? defaultUrl);
      setLoaded(true);
    });
  }, [defaultUrl]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await setGatewayUrl(url.trim());
    setSaved(true);
  }

  // Show nothing until the stored value is read, so the default does not flash first.
  if (!loaded) return null;

  return (
    <section>
      <h3>This device</h3>
      <p>
        Where this app reaches your node. It starts at your node&apos;s public address; if
        your home IP changes and you get an email or webhook, paste the new address here —
        you won&apos;t need to enroll this device again.
      </p>
      <form onSubmit={handleSave}>
        <label htmlFor="gateway-url">Gateway URL</label>{' '}
        <input
          id="gateway-url"
          type="url"
          value={url}
          onChange={(e) => { setUrl(e.target.value); setSaved(false); }}
          placeholder="https://your-node:8443"
          size={32}
        />{' '}
        <button type="submit" disabled={!url.trim()}>Save</button>
        {saved && <span role="status"> Saved.</span>}
      </form>
    </section>
  );
}
