import { useState, useEffect, useCallback, useRef } from 'react';
import { CaInstallSteps } from './CaInstallSteps.tsx';
import { RoadFriends, useRoadFriends } from './RoadFriends.tsx';
import { getGatewayUrl, setGatewayUrl as saveGatewayUrl } from '../lib/gateway-url.ts';
import { deviceFetch } from '../lib/device-rpc.ts';
import { clearDeviceKey } from '../lib/device-key.ts';
import { navigateTo } from '../lib/navigate.ts';
import { ThisDevice } from './ThisDevice.tsx';
import { AddFriend, readAddFriendReply, type AddFriendReply } from './AddFriend.tsx';
import { MyCode } from './MyCode.tsx';
import { RoadApps } from './RoadApps.tsx';
import { InstallHint } from './InstallHint.tsx';
import { trustPageUrl } from '../lib/road-only.ts';
import { parseCodeText } from '../lib/code-text.ts';
import {
  dropHeldCode,
  holdCode,
  loadHeldCodes,
  loadMyCode,
  saveMyCode,
  type HeldCode,
  type SavedCode,
} from '../lib/offline-codes.ts';

// 'refused': the node answered and does not trust this phone any more.
type Connection = 'connecting' | 'online' | 'offline' | 'refused';

// The node's reason when it does not know this phone's key (device-rpc/routes.ts).
const NOT_ENROLLED = 'device not enrolled';

/**
 * The road screen. Shown when this install holds a device key and has no password
 * session. It talks to the configured gateway URL with signed device requests, and
 * offers only the safe road actions, never admin settings. The key comes from context.
 * On the public apps door (`roadOnly`), it talks only to its own address, and lists your
 * apps by their public names.
 */
export function DeviceView({
  keyPair,
  nodeNickname,
  defaultGatewayUrl,
  roadOnly = false,
}: {
  keyPair: CryptoKeyPair;
  nodeNickname: string;
  defaultGatewayUrl: string;
  /** True on the public apps door: the address is fixed, and there is no home address to set. */
  roadOnly?: boolean;
}) {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [gatewayUrl, setGatewayUrl] = useState(defaultGatewayUrl);
  // The name from the sign-in reply. Away from home it is the only source, because
  // the install address, where nodeNickname comes from, is out of reach.
  const [signedInNickname, setSignedInNickname] = useState<string | null>(null);
  // Your node's code text. savedAt is set while it is the phone's saved copy, and null
  // once a sign-in gives the current code.
  const [myCode, setMyCode] = useState<{ codeText: string; savedAt: string | null } | null>(null);
  const myCodeText = myCode?.codeText ?? null;
  // Friends' codes that wait for your node, and what your node said about the ones sent.
  const [held, setHeld] = useState<HeldCode[]>([]);
  const [sent, setSent] = useState<SentCode[]>([]);
  // Goes up by one when you save a new home address, or the phone comes back online,
  // so the screen signs in again.
  const [signInRound, setSignInRound] = useState(0);
  // The road screen's two pages: Home, with your services and the add box, and Friends.
  const [page, setPage] = useState<'home' | 'friends'>('home');
  // True from a "Home address" button until the field on Home has the focus.
  const [focusHomeAddress, setFocusHomeAddress] = useState(false);
  const homeAddressFocused = useCallback(() => setFocusHomeAddress(false), []);
  // False while the answers for the codes sent at sign-in wait for you on the Friends page.
  const [sentSeen, setSentSeen] = useState(true);
  const { friends, reload: reloadFriends } = useRoadFriends(gatewayUrl, keyPair, connection === 'online');
  // The sign-in reads the newest reload through this, so a new address does not sign in again.
  const reloadFriendsRef = useRef(reloadFriends);
  reloadFriendsRef.current = reloadFriends;
  const connectionRef = useRef<Connection>('connecting');
  connectionRef.current = connection;
  // The held codes being sent now. A newer sign-in waits for it, so no code goes twice.
  const sendingRef = useRef<Promise<void>>(Promise.resolve());

  // At start: show the saved code and the held codes at once, before sign-in answers.
  useEffect(() => {
    void loadMyCode().then((saved: SavedCode | null) => {
      if (saved) setMyCode((live) => live ?? saved);
    });
    void loadHeldCodes().then(setHeld);
  }, []);

  // Sign in again when the phone comes back online or the app comes back to the front,
  // but only while the screen has no connection to your node.
  useEffect(() => {
    const retry = () => {
      if (document.visibilityState !== 'visible') return;
      if (connectionRef.current === 'offline') setSignInRound((n) => n + 1);
    };

    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);

    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, []);

  // Always act against the home address as saved now, because you may have just
  // changed it after an IP change. Fall back to the node's public address.
  // On the public apps door, the road screen talks only to its own address.
  const resolveUrl = useCallback(async () => {
    const url = roadOnly ? defaultGatewayUrl : ((await getGatewayUrl()) ?? defaultGatewayUrl);
    setGatewayUrl(url);
    return url;
  }, [defaultGatewayUrl, roadOnly]);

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

      if (reply.codeText) {
        setMyCode({ codeText: reply.codeText, savedAt: null });
        void saveMyCode(reply.codeText);
      }

      const moved = roadOnly ? null : await followPublicAddress(url, reply.publicAddress, keyPair);

      if (cancelled) return;

      if (moved) setGatewayUrl(moved);

      setConnection('online');

      // Show the answers even when a newer sign-in has started: the phone no longer
      // holds these codes, so no later sign-in can show them.
      const sending = sendingRef.current
        .then(() => sendHeldCodes(moved ?? url, keyPair))
        .then((answers) => {
          if (answers.length === 0) return;

          setSent((shown) => [...shown, ...answers]);
          setSentSeen(false);
          void reloadFriendsRef.current();
        });
      sendingRef.current = sending.catch(() => {});
      await sending;

      if (cancelled) return;

      setHeld(await loadHeldCodes());
    })();

    return () => {
      cancelled = true;
    };
  }, [keyPair, resolveUrl, signInRound, roadOnly]);

  // Your phone sends the code to your own node; it never talks to your friend's node.
  // When the phone can not reach your node, it holds the code and sends it at the next sign-in.
  const addFriend = async (code: string): Promise<AddFriendReply> => {
    let response: Response;

    try {
      response = await deviceFetch(await resolveUrl(), keyPair, 'POST', '/device-rpc/peer-invite', { code });
    } catch {
      const nickname = parseCodeText(code)?.nickname ?? '';

      try {
        setHeld(await holdCode(code, nickname));
      } catch {
        return { ok: false, error: 'Could not reach your node, and could not save the code on this phone.' };
      }

      return { ok: true, status: 'held', nickname };
    }

    return readAddFriendReply(response);
  };

  // What waits for you on the Friends page: invites, held codes, and new answers.
  const waitingCount =
    (friends ?? []).filter((f) => f.status !== 'trusted').length + held.length + (sentSeen ? 0 : sent.length);

  function openFriends() {
    setPage('friends');
    setSentSeen(true);
    void reloadFriends();
  }

  // Open Home with the focus on the Home address field, to paste a new address from an alert.
  function openHomeAddress() {
    setPage('home');
    setFocusHomeAddress(true);
  }

  async function removeHeld(codeText: string) {
    setHeld(await dropHeldCode(codeText));
  }

  return (
    <>
      <header>
        {/* The node's name says whose road screen this is. Each page has its own h1. */}
        <p>
          <strong>{signedInNickname ?? nodeNickname}</strong>
        </p>
        <p role="status">
          {connection === 'connecting' && 'Connecting to your node…'}
          {connection === 'online' && 'Trusted device — connected.'}
          {connection === 'offline' && roadOnly && "Can not reach your node. Check this phone's connection."}
          {connection === 'offline' && !roadOnly && (
            <>
              Can not reach your node. If your home address changed, paste the new one in{' '}
              <button type="button" onClick={openHomeAddress}>
                Home address
              </button>
              .
            </>
          )}
          {connection === 'refused' &&
            (roadOnly
              ? 'Your node no longer trusts this phone. Make a code on your admin page at home, then trust this device again.'
              : 'Your node no longer trusts this phone. At home, enroll it again.')}
        </p>
        {connection === 'refused' && (
          <button
            type="button"
            onClick={() => {
              void enrollAgain(roadOnly);
            }}
          >
            {roadOnly ? 'Trust this device again' : 'Enroll this phone again'}
          </button>
        )}
        {/* The road screen has no addresses of its own, so its two pages are buttons, not links. */}
        <nav aria-label="Main">
          <ul>
            <li>
              <button type="button" aria-current={page === 'home' ? 'page' : undefined} onClick={() => setPage('home')}>
                Home
              </button>
            </li>
            <li>
              <button type="button" aria-current={page === 'friends' ? 'page' : undefined} onClick={openFriends}>
                {waitingCount > 0 ? `Friends (${waitingCount})` : 'Friends'}
              </button>
            </li>
          </ul>
        </nav>
      </header>
      {page === 'friends' ? (
        <main>
          <h1>Friends</h1>
          <RoadFriends
            gatewayUrl={gatewayUrl}
            keyPair={keyPair}
            connected={connection === 'online'}
            friends={friends}
            reload={reloadFriends}
            onOpenHome={() => setPage('home')}
          >
            <HeldCodes
              held={held}
              sent={sent}
              remove={(codeText) => {
                void removeHeld(codeText);
              }}
            />
          </RoadFriends>
        </main>
      ) : (
        <main>
          <h1>Home</h1>
          {roadOnly ? (
            <>
              <InstallHint />
              <RoadApps gatewayUrl={gatewayUrl} keyPair={keyPair} connected={connection === 'online'} />
            </>
          ) : (
            <>
              <NewCa gatewayUrl={gatewayUrl} keyPair={keyPair} connected={connection === 'online'} />
              <OpenServices gatewayUrl={gatewayUrl} keyPair={keyPair} connected={connection === 'online'} />
            </>
          )}
          <AddFriend submit={addFriend} ownCodeText={myCodeText} />
          {myCode && <MyCode codeText={myCode.codeText} savedAt={myCode.savedAt} />}
          {/* The key makes the field show the address the screen switched to. On the public
              apps door the address is fixed, so there is no field. */}
          {!roadOnly && (
            <ThisDevice
              key={gatewayUrl}
              defaultUrl={defaultGatewayUrl}
              onSaved={() => setSignInRound((n) => n + 1)}
              focus={focusHomeAddress}
              onFocused={homeAddressFocused}
            />
          )}
        </main>
      )}
    </>
  );
}

/** A held code that the phone sent at sign-in, and what your node answered. */
interface SentCode {
  nickname: string;
  reply: AddFriendReply;
}

/**
 * Send each held code to your node, oldest first, and stop holding each one that your
 * node answers, even with an error: a code it refused now would be refused later too.
 * Stop at the first code that can not reach your node. Used after each sign-in.
 *
 * @complexity O(n) network round trips in the number of held codes
 */
async function sendHeldCodes(url: string, keyPair: CryptoKeyPair): Promise<SentCode[]> {
  const answers: SentCode[] = [];

  for (const held of await loadHeldCodes()) {
    let response: Response;

    try {
      response = await deviceFetch(url, keyPair, 'POST', '/device-rpc/peer-invite', { code: held.codeText });
    } catch {
      break;
    }

    const reply = await readAddFriendReply(response);
    answers.push({ nickname: reply.ok && reply.nickname ? reply.nickname : held.nickname, reply });
    await dropHeldCode(held.codeText);
  }

  return answers;
}

// What your node said about a held code, in one line.
function sentText({ nickname, reply }: SentCode): string {
  if (!reply.ok) return `${nickname}: ${reply.error}`;
  if (reply.status === 'trusted') return `You and ${nickname} are friends.`;
  if (reply.status === 'invite_failed') return `Sent ${nickname}'s code. Waiting for ${nickname}'s node.`;

  return `Sent ${nickname}'s code. You are friends when ${nickname} adds you too.`;
}

/**
 * The friends' codes that wait for your node, each with a Remove button, and what your
 * node said about the codes sent at the last sign-in.
 */
function HeldCodes({ held, sent, remove }: { held: HeldCode[]; sent: SentCode[]; remove: (codeText: string) => void }) {
  if (held.length === 0 && sent.length === 0) return null;

  return (
    <section>
      <h2>Saved codes</h2>
      {sent.length > 0 && (
        <ul aria-label="Sent to your node">
          {sent.map((answer, i) => (
            <li key={i}>{sentText(answer)}</li>
          ))}
        </ul>
      )}
      {held.length > 0 && (
        <>
          <p>Your phone sends these to your node when it can reach it.</p>
          <ul aria-label="Waiting to send">
            {held.map((code) => (
              <li key={code.codeText}>
                {code.nickname || 'A friend'}, saved {new Date(code.heldAt).toLocaleDateString()}{' '}
                <button type="button" onClick={() => remove(code.codeText)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

interface NodeCas {
  current: string | null;
  next: string | null;
  overlapEndsAt: string | null;
  /** Such as "idk-net-56dccf74-my-node-ca-new.crt"; an older node sends none. */
  fileName?: string;
}

// An older node sends no file name.
const FALLBACK_CA_FILE_NAME = 'idk-net-ca-new.crt';

// Save a CA certificate as a file, so the phone can install it from its settings.
function saveCaFile(pem: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([pem], { type: 'application/x-x509-ca-cert' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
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
  const fileName = cas?.fileName ?? FALLBACK_CA_FILE_NAME;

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
      <button type="button" onClick={() => saveCaFile(pem, fileName)}>
        Download the new CA
      </button>
      <CaInstallSteps fileName={fileName} />
      <p>After you install it, close this app fully and open it again.</p>
    </section>
  );
}

interface RoadService {
  name: string;
  /** The path to open the service at on the gateway, where the device session signs you in. Null for other apps. */
  path: string | null;
  /** The address of an app with its own name, such as `https://social.<hash>.idknet/`. It opens through the tunnel. */
  address: string | null;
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
  async function open(path: string) {
    try {
      const res = await deviceFetch(gatewayUrl, keyPair, 'POST', '/device-rpc/open-link', { path });

      if (!res.ok) throw new Error(`open-link returned ${res.status}`);

      const { url } = (await res.json()) as { url: string };
      navigateTo(`${gatewayUrl}${url}`);
    } catch {
      navigateTo(`${gatewayUrl}${path}`);
    }
  }

  return (
    <section>
      <h2>Your services</h2>
      {services === null && (
        <p>{connected ? 'Loading your services…' : 'Your services show here when this phone reaches your node.'}</p>
      )}
      {services !== null && services.length === 0 && <p>No services to open.</p>}
      {services !== null && services.length > 0 && (
        <ul>
          {services.map((s) => (
            <li key={s.name}>
              <ServiceEntry service={s} gatewayUrl={gatewayUrl} onOpenPath={(path) => void open(path)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * One service on the road screen. A path service opens through a one-visit link on the
 * gateway. An app with its own name opens at its address, which works when the tunnel is on.
 * A service with neither shows its name only, so the screen never links to nowhere.
 *
 * @complexity O(1)
 */
function ServiceEntry({
  service,
  gatewayUrl,
  onOpenPath,
}: {
  service: RoadService;
  gatewayUrl: string;
  onOpenPath: (path: string) => void;
}) {
  const { name, path, address } = service;

  if (path) {
    return (
      <a
        href={`${gatewayUrl}${path}`}
        onClick={(event) => {
          event.preventDefault();
          onOpenPath(path);
        }}
      >
        Open {name}
      </a>
    );
  }

  if (address) {
    return (
      <>
        <a href={address}>Open {name}</a>
        <br />
        <small>Opens through the tunnel. Turn on the tunnel in the WireGuard app first.</small>
      </>
    );
  }

  return <>{name}</>;
}

interface SignInReply {
  nickname: string | null;
  publicAddress: string | null;
  codeText: string | null;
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
      codeText: body?.node?.codeText ?? null,
    };
  } catch {
    return 'offline';
  }
}

/**
 * Forget this phone's old key and open the enroll page, or the trust page on the public apps
 * door. The key is useless once the node refuses it, and while the app holds a key it shows
 * only the road screen.
 *
 * @complexity O(1)
 */
async function enrollAgain(roadOnly: boolean): Promise<void> {
  await clearDeviceKey();
  window.location.assign(roadOnly ? trustPageUrl() : '/admin/enroll');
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
