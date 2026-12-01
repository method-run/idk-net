import { useState, useEffect, useCallback } from 'react';
import { getGatewayUrl } from '../lib/gateway-url.ts';
import { deviceFetch } from '../lib/device-rpc.ts';
import { ThisDevice } from './ThisDevice.tsx';

type Connection = 'connecting' | 'online' | 'offline';

/**
 * The road screen. Shown when this install holds a device key and has no password
 * session. It talks to the configured gateway URL with signed device requests, and
 * offers only the safe road actions, never admin settings. The key comes from context.
 */
export function DeviceView({
  keyPair,
  nodeNickname,
  defaultGatewayUrl,
}: {
  keyPair: CryptoKeyPair;
  nodeNickname: string;
  defaultGatewayUrl: string;
}) {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [gatewayUrl, setGatewayUrl] = useState(defaultGatewayUrl);
  // The name from the sign-in reply. Away from home it is the only source, because
  // the install address, where nodeNickname comes from, is out of reach.
  const [signedInNickname, setSignedInNickname] = useState<string | null>(null);

  // Always act against the gateway URL as configured now, because you may have just
  // changed it after an IP change. Fall back to the node's public address.
  const resolveUrl = useCallback(async () => {
    const url = (await getGatewayUrl()) ?? defaultGatewayUrl;
    setGatewayUrl(url);
    return url;
  }, [defaultGatewayUrl]);

  // On start: sign in with the device key, so the session cookie is set for opening
  // services, and so the screen can say whether the node can be reached.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const url = await resolveUrl();

      try {
        const res = await deviceFetch(url, keyPair, 'POST', '/device-rpc/login', null);

        if (cancelled) return;

        setConnection(res.ok ? 'online' : 'offline');

        if (res.ok) {
          const body = await res.json().catch(() => null);
          setSignedInNickname(body?.node?.nickname ?? null);
        }
      } catch {
        if (!cancelled) setConnection('offline');
      }
    })();

    return () => { cancelled = true; };
  }, [keyPair, resolveUrl]);

  return (
    <>
      <header>
        <h1>{signedInNickname ?? nodeNickname}</h1>
        <p role="status">
          {connection === 'connecting' && 'Connecting to your node…'}
          {connection === 'online' && 'Trusted device — connected.'}
          {connection === 'offline' && 'Can’t reach your node. If your home address changed, update the gateway URL below.'}
        </p>
      </header>
      <main>
        <OpenServices gatewayUrl={gatewayUrl} keyPair={keyPair} connected={connection === 'online'} />
        <InviteFriend keyPair={keyPair} resolveUrl={resolveUrl} />
        <UpdateAddress keyPair={keyPair} resolveUrl={resolveUrl} />
        <ThisDevice defaultUrl={defaultGatewayUrl} />
      </main>
    </>
  );
}

interface RoadService {
  name: string;
  /** The path to open the service at on the gateway, where the device session signs you in. */
  path: string;
}

/** Action: open one of your services. The list comes from the node once the device is signed in. */
function OpenServices({ gatewayUrl, keyPair, connected }: { gatewayUrl: string; keyPair: CryptoKeyPair; connected: boolean }) {
  const [services, setServices] = useState<RoadService[] | null>(null);

  useEffect(() => {
    if (!connected) return;

    let cancelled = false;

    (async () => {
      try {
        const res = await deviceFetch(gatewayUrl, keyPair, 'GET', '/device-rpc/services', null);
        const data = res.ok ? ((await res.json()) as { services: RoadService[] }) : { services: [] };
        if (!cancelled) setServices(data.services);
      } catch {
        if (!cancelled) setServices([]);
      }
    })();

    return () => { cancelled = true; };
  }, [gatewayUrl, keyPair, connected]);

  return (
    <section>
      <h2>Your services</h2>
      {services === null && <p>Loading your services…</p>}
      {services !== null && services.length === 0 && <p>No services to open.</p>}
      {services !== null && services.length > 0 && (
        <ul>
          {services.map((s) => (
            <li key={s.name}>
              <a href={`${gatewayUrl}${s.path}`}>Open {s.name}</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Action: invite a friend's node as a peer, from their pasted contact card. */
function InviteFriend({ keyPair, resolveUrl }: { keyPair: CryptoKeyPair; resolveUrl: () => Promise<string> }) {
  const [card, setCard] = useState('');
  const [result, setResult] = useState('');

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setResult('');

    let contactCard: unknown;

    try {
      contactCard = JSON.parse(card);
    } catch {
      setResult('That doesn’t look like a valid contact card (invalid JSON).');
      return;
    }

    try {
      const res = await deviceFetch(await resolveUrl(), keyPair, 'POST', '/device-rpc/peer-invite', { contactCard });
      setResult(res.ok ? 'Invite sent.' : `Couldn’t send the invite (${res.status}).`);
    } catch {
      setResult('Couldn’t reach your node.');
    }
  }

  return (
    <section>
      <h2>Make a friend</h2>
      <form onSubmit={invite}>
        <label htmlFor="friend-card">Their contact card</label>
        <textarea id="friend-card" value={card} onChange={(e) => setCard(e.target.value)} required />
        <button type="submit" disabled={!card.trim()}>Send invite</button>
      </form>
      {result && <p role="alert">{result}</p>}
    </section>
  );
}

/** Action: tell the node its new public address, when you learn it changed. */
function UpdateAddress({ keyPair, resolveUrl }: { keyPair: CryptoKeyPair; resolveUrl: () => Promise<string> }) {
  const [nodeUrl, setNodeUrl] = useState('');
  const [result, setResult] = useState('');

  async function update(e: React.FormEvent) {
    e.preventDefault();
    setResult('');

    try {
      const res = await deviceFetch(await resolveUrl(), keyPair, 'PUT', '/device-rpc/public-ip', { nodeUrl: nodeUrl.trim() });
      setResult(res.ok ? 'Address updated.' : `Couldn’t update the address (${res.status}).`);
    } catch {
      setResult('Couldn’t reach your node.');
    }
  }

  return (
    <section>
      <h2>Update your node&apos;s address</h2>
      <form onSubmit={update}>
        <label htmlFor="new-node-url">New public address</label>
        <input id="new-node-url" type="url" value={nodeUrl} onChange={(e) => setNodeUrl(e.target.value)} placeholder="https://your-node:8443" required />
        <button type="submit" disabled={!nodeUrl.trim()}>Update</button>
      </form>
      {result && <p role="alert">{result}</p>}
    </section>
  );
}
