import { useState, useEffect, useCallback } from 'react';
import QRCode from 'qrcode';
import { getGatewayUrl, setGatewayUrl as saveGatewayUrl } from '../lib/gateway-url.ts';
import { deviceFetch } from '../lib/device-rpc.ts';
import { clearDeviceKey } from '../lib/device-key.ts';
import { navigateTo } from '../lib/navigate.ts';
import { ThisDevice } from './ThisDevice.tsx';
import { QrScanner } from './QrScanner.tsx';

// 'refused': the node answered and does not trust this phone any more.
type Connection = 'connecting' | 'online' | 'offline' | 'refused';

// The node's reason when it does not know this phone's key (device-rpc/routes.ts).
const NOT_ENROLLED = 'device not enrolled';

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
  // Your node's contact card, from the sign-in reply. The screen shows it as a QR code.
  const [myCard, setMyCard] = useState<FriendCard | null>(null);
  // Goes up by one when you save a new home address, so the screen signs in again there.
  const [signInRound, setSignInRound] = useState(0);

  // Always act against the home address as saved now, because you may have just
  // changed it after an IP change. Fall back to the node's public address.
  const resolveUrl = useCallback(async () => {
    const url = (await getGatewayUrl()) ?? defaultGatewayUrl;
    setGatewayUrl(url);
    return url;
  }, [defaultGatewayUrl]);

  // On start, and after you save a new home address: sign in with the device key, so
  // the session cookie is set for opening services, and so the screen can say whether
  // the node can be reached. Then follow the node's public address if it moved.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      setConnection('connecting');
      const url = await resolveUrl();
      const reply = await signIn(url, keyPair);

      if (cancelled) return;

      if (reply === 'refused' || reply === 'offline') {
        setConnection(reply);
        return;
      }

      setSignedInNickname(reply.nickname);
      setMyCard(reply.contactCard);
      const moved = await followPublicAddress(url, reply.publicAddress, keyPair);

      if (cancelled) return;

      if (moved) setGatewayUrl(moved);

      setConnection('online');
    })();

    return () => {
      cancelled = true;
    };
  }, [keyPair, resolveUrl, signInRound]);

  return (
    <>
      <header>
        <h1>{signedInNickname ?? nodeNickname}</h1>
        <p role="status">
          {connection === 'connecting' && 'Connecting to your node…'}
          {connection === 'online' && 'Trusted device — connected.'}
          {connection === 'offline' && 'Can’t reach your node. If your home address changed, paste the new one below.'}
          {connection === 'refused' && 'Your node no longer trusts this phone. At home, enroll it again.'}
        </p>
        {connection === 'refused' && (
          <button
            onClick={() => {
              void enrollAgain();
            }}
          >
            Enroll this phone again
          </button>
        )}
      </header>
      <main>
        <NewCa gatewayUrl={gatewayUrl} keyPair={keyPair} connected={connection === 'online'} />
        <OpenServices gatewayUrl={gatewayUrl} keyPair={keyPair} connected={connection === 'online'} />
        <InviteFriend keyPair={keyPair} resolveUrl={resolveUrl} myCard={myCard} />
        {myCard && <MyContactCard card={myCard} />}
        {/* The key makes the field show the address the screen switched to. */}
        <ThisDevice key={gatewayUrl} defaultUrl={defaultGatewayUrl} onSaved={() => setSignInRound((n) => n + 1)} />
      </main>
    </>
  );
}

interface NodeCas {
  current: string | null;
  next: string | null;
  overlapEndsAt: string | null;
}

// Save a CA certificate as a file, so the phone can install it from its settings.
function saveCaFile(pem: string) {
  const url = URL.createObjectURL(new Blob([pem], { type: 'application/x-x509-ca-cert' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'idknet-ca-new.crt';
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Get your node's new CA on this phone. Shown when the owner has prepared a new CA, or
 * switched to one and the old CA still works during the overlap. The call goes to the
 * public door, which this phone can still reach with the old CA.
 */
function NewCa({ gatewayUrl, keyPair, connected }: { gatewayUrl: string; keyPair: CryptoKeyPair; connected: boolean }) {
  const [cas, setCas] = useState<NodeCas | null>(null);

  useEffect(() => {
    if (!connected) return;

    let cancelled = false;

    (async () => {
      try {
        const res = await deviceFetch(gatewayUrl, keyPair, 'GET', '/device-rpc/ca', null);
        if (res.ok && !cancelled) setCas((await res.json()) as NodeCas);
      } catch {
        // No offer when the node does not answer.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, keyPair, connected]);

  // Before the switch: the prepared CA. During the overlap: the CA now in use.
  const pem = cas?.next ?? (cas?.overlapEndsAt ? cas.current : null);

  if (!pem) return null;

  return (
    <section>
      <h2>Your node&apos;s new CA</h2>
      {cas?.next ? (
        <p>Your node has a new CA ready. Install it on this phone before the switch.</p>
      ) : (
        <p>
          Your node switched to a new CA. If you have not yet, install it on this phone before{' '}
          {new Date(cas!.overlapEndsAt!).toLocaleDateString()}. After that, this phone needs it to reach your node.
        </p>
      )}
      <button onClick={() => saveCaFile(pem)}>Download the new CA</button>
      <details>
        <summary>How to install it</summary>
        <ul>
          <li>
            Android: open Settings → Security &amp; privacy → More security &amp; privacy → Encryption &amp; credentials
            → Install a certificate → CA certificate, and pick idknet-ca-new.crt from Downloads.
          </li>
          <li>
            iPhone or iPad: tap Allow, then open Settings → General → VPN &amp; Device Management and install the
            profile. Then turn on full trust in Settings → General → About → Certificate Trust Settings.
          </li>
        </ul>
        <p>Then close this app fully and open it again.</p>
      </details>
    </section>
  );
}

interface RoadService {
  name: string;
  /** The path to open the service at on the gateway, where the device session signs you in. */
  path: string;
}

/** Action: open one of your services. The list comes from the node once the device is signed in. */
function OpenServices({
  gatewayUrl,
  keyPair,
  connected,
}: {
  gatewayUrl: string;
  keyPair: CryptoKeyPair;
  connected: boolean;
}) {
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

    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, keyPair, connected]);

  // Open a service through a one-visit link from the node. The visit sets the session as
  // the door's own cookie, which iOS keeps. iOS drops the cookie from the sign-in, because
  // the app calls the door from another site. If the node can not give a link, the plain
  // address still works where the sign-in cookie was kept, as on Android.
  async function open(service: RoadService) {
    try {
      const res = await deviceFetch(gatewayUrl, keyPair, 'POST', '/device-rpc/open-link', { path: service.path });

      if (!res.ok) throw new Error(`open-link returned ${res.status}`);

      const { url } = (await res.json()) as { url: string };
      navigateTo(`${gatewayUrl}${url}`);
    } catch {
      navigateTo(`${gatewayUrl}${service.path}`);
    }
  }

  return (
    <section>
      <h2>Your services</h2>
      {services === null && <p>Loading your services…</p>}
      {services !== null && services.length === 0 && <p>No services to open.</p>}
      {services !== null && services.length > 0 && (
        <ul>
          {services.map((s) => (
            <li key={s.name}>
              <a
                href={`${gatewayUrl}${s.path}`}
                onClick={(event) => {
                  event.preventDefault();
                  void open(s);
                }}
              >
                Open {s.name}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The fields of a contact card the road screen reads. The node checks the rest. */
interface FriendCard {
  nickname?: string;
  public_key?: string;
  endpoints?: string[];
}

const OWN_CODE_MESSAGE = 'That’s your own code. Scan your friend’s code instead.';

/**
 * Read a contact card from scanned or pasted text. Null when the text is not a card.
 *
 * @complexity O(n) where n is the text length
 */
function parseCard(text: string): FriendCard | null {
  try {
    const card = JSON.parse(text) as unknown;
    return card && typeof card === 'object' && !Array.isArray(card) ? (card as FriendCard) : null;
  } catch {
    return null;
  }
}

/**
 * Action: invite a friend's node. Scan the QR code on their screen and check who it
 * is before you send, or paste their contact card.
 */
function InviteFriend({
  keyPair,
  resolveUrl,
  myCard,
}: {
  keyPair: CryptoKeyPair;
  resolveUrl: () => Promise<string>;
  /** Your own card, so the screen can catch a scan of your own code. Null until sign-in. */
  myCard: FriendCard | null;
}) {
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<FriendCard | null>(null);
  const [card, setCard] = useState('');
  const [result, setResult] = useState('');

  async function send(contactCard: FriendCard) {
    setResult('');

    try {
      const response = await deviceFetch(await resolveUrl(), keyPair, 'POST', '/device-rpc/peer-invite', {
        contactCard,
      });

      if (response.ok) {
        setResult('Invite sent.');
        setScanned(null);
        setCard('');
      } else {
        let responseJson: unknown;

        try {
          responseJson = await response.json();
        } catch {
          // Non-JSON body is fine, no need to log
        }

        const jsonErrorIfExists =
          responseJson &&
          typeof responseJson === 'object' &&
          'error' in responseJson &&
          typeof responseJson.error === 'string'
            ? responseJson.error
            : undefined;

        setResult(`Couldn’t send the invite: ${jsonErrorIfExists ?? response.status}.`);
      }
    } catch {
      setResult('Couldn’t reach your node.');
    }
  }

  function onScan(text: string) {
    setScanning(false);
    const parsed = parseCard(text);

    if (!parsed) {
      setResult('That QR code is not a contact card.');
      return;
    }

    if (isOwnCard(parsed, myCard)) {
      setResult(OWN_CODE_MESSAGE);
      return;
    }

    setResult('');
    setScanned(parsed);
  }

  function onPaste(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseCard(card);

    if (!parsed) {
      setResult('That doesn’t look like a valid contact card (invalid JSON).');
      return;
    }

    if (isOwnCard(parsed, myCard)) {
      setResult('That’s your own contact card. Paste your friend’s card instead.');
      return;
    }

    void send(parsed);
  }

  return (
    <section>
      <h2>Make a friend</h2>
      {scanning && <QrScanner onResult={onScan} onCancel={() => setScanning(false)} />}
      {!scanning && !scanned && (
        <button
          type="button"
          onClick={() => {
            setResult('');
            setScanning(true);
          }}
        >
          Scan their code
        </button>
      )}
      {scanned && (
        <div>
          <p>
            Invite <strong>{scanned.nickname ?? 'this node'}</strong>
            {scanned.endpoints?.[0] && <> at {scanned.endpoints[0]}</>}?
          </p>
          <button
            type="button"
            onClick={() => {
              void send(scanned);
            }}
          >
            Send invite
          </button>
          <button type="button" onClick={() => setScanned(null)}>
            Cancel
          </button>
        </div>
      )}
      {!scanning && !scanned && (
        <form onSubmit={onPaste}>
          <label htmlFor="friend-card">Or paste their contact card</label>
          <textarea id="friend-card" value={card} onChange={(e) => setCard(e.target.value)} required />
          <button type="submit" disabled={!card.trim()}>
            Send invite
          </button>
        </form>
      )}
      {result && <p role="alert">{result}</p>}
    </section>
  );
}

/**
 * True when a card is your own node's card. The node refuses it too, but the screen
 * catches it first, so you see why at once.
 *
 * @complexity O(1)
 */
function isOwnCard(card: FriendCard, myCard: FriendCard | null): boolean {
  return Boolean(myCard?.public_key && card.public_key === myCard.public_key);
}

/** Your node's contact card as a QR code, for a friend to scan, with a copy button. */
function MyContactCard({ card }: { card: FriendCard }) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const text = JSON.stringify(card);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(text)
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [text]);

  async function copy() {
    await navigator.clipboard.writeText(JSON.stringify(card, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section>
      <h2>My contact card</h2>
      <p>To make a friend, let them scan this code.</p>
      {qr && <img src={qr} alt="My contact card QR code" style={{ width: '100%', maxWidth: '20rem' }} />}
      <button
        type="button"
        onClick={() => {
          void copy();
        }}
      >
        {copied ? 'Copied' : 'Copy my card'}
      </button>
    </section>
  );
}

interface SignInReply {
  nickname: string | null;
  publicAddress: string | null;
  contactCard: FriendCard | null;
}

/**
 * Sign in at one address with the device key. 'refused' when the node answers that it
 * does not trust this phone, and 'offline' when it does not answer or fails.
 *
 * @complexity O(1) network round trip
 */
async function signIn(url: string, keyPair: CryptoKeyPair): Promise<SignInReply | 'refused' | 'offline'> {
  try {
    const res = await deviceFetch(url, keyPair, 'POST', '/device-rpc/login', null);

    const body = await res.json().catch(() => null);

    // Only "not enrolled" means the node no longer trusts this phone. Other refusals,
    // such as a wrong clock on the phone, leave the key worth keeping.
    if (res.status === 401 && body?.error === NOT_ENROLLED) return 'refused';

    if (!res.ok) return 'offline';

    return {
      nickname: body?.node?.nickname ?? null,
      publicAddress: body?.node?.publicAddress ?? null,
      contactCard: body?.node?.contactCard ?? null,
    };
  } catch {
    return 'offline';
  }
}

/**
 * Forget this phone's old key and open the enroll page. The key is useless once the
 * node refuses it, and while the app holds a key it shows only the road screen.
 *
 * @complexity O(1)
 */
async function enrollAgain(): Promise<void> {
  await clearDeviceKey();
  window.location.assign('/admin/enroll');
}

/**
 * When the node's public address differs from the phone's home address, sign in at the
 * public address, and save it as the home address only if that works. So a home address
 * that works is never replaced by one that does not, such as a localhost default, or the
 * public IP seen from inside the home network. Gives the new address, or null.
 *
 * @complexity O(1) network round trip, and only when the addresses differ
 */
async function followPublicAddress(
  current: string,
  publicAddress: string | null,
  keyPair: CryptoKeyPair,
): Promise<string | null> {
  if (!publicAddress || sameAddress(current, publicAddress)) return null;

  const reply = await signIn(publicAddress, keyPair);

  if (reply === 'refused' || reply === 'offline') return null;

  await saveGatewayUrl(publicAddress);
  return publicAddress;
}

/**
 * Compare two addresses, ignoring a trailing slash and letter case.
 * @complexity O(n) in address length
 */
function sameAddress(a: string, b: string): boolean {
  const normalize = (url: string) => url.trim().replace(/\/+$/, '').toLowerCase();
  return normalize(a) === normalize(b);
}
