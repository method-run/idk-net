import { useState } from 'react';
import { QrScanner } from './QrScanner.tsx';
import { MyCode } from './MyCode.tsx';
import { parseCodeText, type CodeText } from '../lib/code-text.ts';

/** How an add ended. 'held': the phone could not reach your node, and keeps the code to send later. */
export type AddStatus = 'trusted' | 'invited' | 'invite_failed' | 'held';

/** What the node answered when you added a friend. */
export type AddFriendReply = { ok: true; status: AddStatus; nickname: string } | { ok: false; error: string };

const NOT_A_CODE = 'That is not an idk-net code. It must contain "IDK4:".';
const OWN_CODE = 'That is your own code. Scan or paste your friend’s code instead.';

/**
 * Add a friend: scan their QR code or paste their code text, check who it is, and send
 * it to your node. Then tell you what comes next: show or send them your code, or that
 * you are friends. Used on the Friends page (session) and on the road screen (device key).
 */
export function AddFriend({
  submit,
  ownCodeText,
  onAdded,
}: {
  /** Send the code text to your own node. */
  submit: (codeText: string) => Promise<AddFriendReply>;
  /** Your own code text: the screen catches a scan of your own code, and shows it after an add. */
  ownCodeText: string | null;
  onAdded?: () => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [pasted, setPasted] = useState('');
  const [pending, setPending] = useState<{ code: CodeText; how: 'scan' | 'paste' } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{
    name: string;
    status: AddStatus;
    how: 'scan' | 'paste';
  } | null>(null);
  const ownNodeCode = ownCodeText ? parseCodeText(ownCodeText)?.nodeCode : null;

  function read(text: string, how: 'scan' | 'paste') {
    setError('');
    setDone(null);
    const code = parseCodeText(text);

    if (!code) {
      setError(NOT_A_CODE);
      return;
    }

    if (code.nodeCode === ownNodeCode) {
      setError(OWN_CODE);
      return;
    }

    setPending({ code, how });
  }

  async function send() {
    if (!pending) return;

    setSending(true);
    setError('');
    const reply = await submit(pending.code.text);
    setSending(false);

    if (!reply.ok) {
      setError(reply.error);
      return;
    }

    setDone({ name: reply.nickname || pending.code.nickname, status: reply.status, how: pending.how });
    setPending(null);
    setPasted('');
    onAdded?.();
  }

  return (
    <section id="add-friend">
      <h2>Add a friend</h2>
      <p>You and your friend add each other. The order does not matter. Scan or paste their code here.</p>
      {scanning && (
        <QrScanner
          onResult={(text) => {
            setScanning(false);
            read(text, 'scan');
          }}
          onCancel={() => setScanning(false)}
        />
      )}
      {!scanning && !pending && (
        <>
          <p>
            <button
              type="button"
              onClick={() => {
                setError('');
                setDone(null);
                setScanning(true);
              }}
            >
              Scan their code
            </button>
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              read(pasted, 'paste');
            }}
          >
            <label htmlFor="friend-code">Or paste the message with their code</label>
            <textarea id="friend-code" value={pasted} onChange={(e) => setPasted(e.target.value)} required />
            <p>
              <button type="submit" disabled={!pasted.trim()}>
                Next
              </button>
            </p>
          </form>
        </>
      )}
      {pending && (
        <div>
          <p>
            Add <strong>{pending.code.nickname || 'this node'}</strong> at {pending.code.address}?
          </p>
          <button
            type="button"
            disabled={sending}
            onClick={() => {
              void send();
            }}
          >
            {sending ? 'Adding…' : 'Add friend'}
          </button>{' '}
          <button type="button" disabled={sending} onClick={() => setPending(null)}>
            Cancel
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {done && <AddResult {...done} ownCodeText={ownCodeText} />}
    </section>
  );
}

// What comes next after an add: you are friends, or they must add you too.
function AddResult({
  name,
  status,
  how,
  ownCodeText,
}: {
  name: string;
  status: AddStatus;
  how: 'scan' | 'paste';
  ownCodeText: string | null;
}) {
  if (status === 'trusted') return <p role="status">You and {name} are friends.</p>;

  const next = how === 'scan' ? `Now show ${name} your code.` : `Now send ${name} your code.`;

  return (
    <div>
      <p role="status">
        {status === 'invite_failed' && `Added ${name}. Waiting for ${name}'s node. Your node keeps trying. ${next}`}
        {status === 'invited' && `${next} You are friends when ${name} adds you too.`}
        {status === 'held' && `Saved. Your phone sends ${name}'s code to your node when it can reach it. ${next}`}
      </p>
      {ownCodeText && <MyCode codeText={ownCodeText} heading="Your code" nested />}
    </div>
  );
}

/**
 * Read the node's answer to an add: the saved friend, or the error it gave.
 *
 * @complexity O(n) in the response size
 */
export async function readAddFriendReply(response: Response): Promise<AddFriendReply> {
  const body = (await response.json().catch(() => null)) as {
    status?: string;
    nickname?: string;
    error?: string;
  } | null;

  if (!response.ok) return { ok: false, error: body?.error ?? `Your node answered ${response.status}` };

  // card_pending: your node has the code but not the card yet. To you it is the same wait
  // as an invite with no answer: your node keeps trying.
  const status =
    body?.status === 'trusted'
      ? 'trusted'
      : body?.status === 'invite_failed' || body?.status === 'card_pending'
        ? 'invite_failed'
        : 'invited';

  return { ok: true, status, nickname: body?.nickname ?? '' };
}
