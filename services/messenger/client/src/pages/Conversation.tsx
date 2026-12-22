import { Link, useParams } from '@tanstack/react-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ApiError,
  HASH_DOMAIN_PATTERN,
  NOT_A_FRIEND_CODE,
  SIGNED_OUT_TEXT,
  describeError,
  getMessages,
  retryMessage,
  sendMessage,
} from '../api.ts';
import { useFriends } from '../friends.tsx';
import { formatMessageTime } from '../time.ts';
import type { DeliveryFailure, Message } from '../types.ts';

// How often an open conversation asks for new messages.
const POLL_MS = 3_000;

// Within this many pixels of the end, the list counts as "at the bottom", so it follows new messages.
const BOTTOM_SLACK_PX = 48;

// The server takes at most this many characters. The box shows the count from COUNT_FROM on.
const MAX_MESSAGE_LENGTH = 4000;
const COUNT_FROM = 3800;

// After this long, "Sending…" becomes "Still sending…". A friend's node that is off takes up to 15 s.
const SLOW_SEND_MS = 5_000;

/** What each failure reason means, in the user's words. */
const FAILURE_TEXT: Record<DeliveryFailure, string> = {
  unreachable: "Your friend's node did not answer.",
  'no-messenger': 'Your friend has no messenger.',
  refused: "Your friend's node refused the message.",
  busy: "Your friend's node is busy. Try again soon.",
  blocked: 'You blocked this friend.',
};

/**
 * The text for a friend who is no longer in your friend list: you blocked or removed them.
 * Shown in place of the message box.
 *
 * @complexity O(1)
 */
function goneText(
  /** Null when the page never had the friend's name. */
  name: string | null,
): string {
  return name ? `${name} is no longer your friend.` : 'This node is not one of your friends.';
}

/**
 * The text for a send that the server refused.
 *
 * @complexity O(1)
 */
function sendErrorText(err: ApiError): string {
  if (err.status === 401) return SIGNED_OUT_TEXT;

  if (err.status === 413) return 'The message is too long.';

  if (err.status === 400 && err.serverText) return err.serverText;

  return 'Could not send the message.';
}

/**
 * The route for one conversation. A new friend gets a fresh view, so the scroll and the draft start again.
 *
 * @complexity O(1)
 */
export function ConversationPage() {
  const { hashDomain } = useParams({ from: '/chat/$hashDomain' });
  const { conversations, goodReads } = useFriends();

  if (!HASH_DOMAIN_PATTERN.test(hashDomain)) {
    return (
      <section className="pick-friend" aria-labelledby="conversation-heading">
        <h2 id="conversation-heading">No such friend</h2>
        <p>This address does not name a friend.</p>
        <Link to="/">Back to your friends</Link>
      </section>
    );
  }

  const friend = conversations.find((c) => c.hashDomain === hashDomain);
  // Only a friend list that loaded once can say that the friend is gone. A failed read later
  // keeps the last list, so one failed read does not bring the box back for a blocked friend.
  const gone = goodReads > 0 && !friend;

  return (
    <Conversation
      key={hashDomain}
      hashDomain={hashDomain}
      nickname={friend?.nickname ?? null}
      gone={gone}
      listReads={goodReads}
    />
  );
}

/**
 * Put a message into the list in place of the copy with the same id, or add it at the end.
 *
 * @complexity O(n) where n is the number of messages
 */
function upsert(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((m) => m.id === message.id);

  if (index === -1) return [...messages, message];

  return messages.map((m, i) => (i === index ? message : m));
}

/**
 * Add or remove one id in a set held in state, as a new set.
 *
 * @complexity O(n) where n is the set size
 */
function withId(ids: Set<string>, id: string, present: boolean): Set<string> {
  const next = new Set(ids);

  if (present) next.add(id);
  else next.delete(id);

  return next;
}

/**
 * One conversation: the messages, oldest at the top and newest at the bottom, and the message box under them.
 * Asks for new messages every POLL_MS. Stays at the bottom when a new message comes, unless you scrolled up.
 * When the friend leaves your friend list, a notice takes the place of the box, and the messages stay.
 *
 * @complexity O(n) per render, where n is the number of messages
 */
export function Conversation({
  hashDomain,
  nickname: listedName,
  gone: goneFromList,
  listReads,
}: {
  hashDomain: string;
  /** The friend's name from the friend list. Null while the list loads, and after the friend leaves it. */
  nickname: string | null;
  /** True when the friend list no longer has this friend: you blocked or removed them. */
  gone: boolean;
  /** How many reads of the friend list worked. Each new read ends the send's own "not a friend". */
  listReads: number;
}) {
  const { reload: reloadFriends } = useFriends();
  // The page keeps the friend's last name after they leave the list, so the notice can name them.
  const knownNameRef = useRef<string | null>(null);
  knownNameRef.current = listedName ?? knownNameRef.current;
  const knownName = knownNameRef.current;
  const nickname = knownName ?? hashDomain;
  const [messages, setMessages] = useState<Message[]>([]);
  const [olderHidden, setOlderHidden] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [slowSend, setSlowSend] = useState(false);
  const [sendError, setSendError] = useState('');
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [stillNotDelivered, setStillNotDelivered] = useState<Set<string>>(new Set());
  const [announcement, setAnnouncement] = useState({ text: '', key: 0 });
  const scrollerRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const atBottomRef = useRef(true);
  // A read that started before a send or a retry ended can hold an old copy. Each change
  // moves the version on, and a read for an older version is dropped.
  const versionRef = useRef(0);
  // Each read gets a number. Only the newest read's answer counts.
  const loadSeqRef = useRef(0);
  const loadsRunningRef = useRef(0);
  const sendingRef = useRef(false);
  // The ids seen so far. Null until the first read, so the first read announces nothing.
  const knownIdsRef = useRef<Set<string> | null>(null);
  // The friend's name can arrive after the first read. A ref keeps the reads from starting again.
  const nicknameRef = useRef(nickname);
  nicknameRef.current = nickname;

  // The server refused a send because the friend is not in the list. This shows the notice
  // until the friend list is read again, so it does not wait for the next read.
  const [sendFoundGone, setSendFoundGone] = useState(false);
  const gone = goneFromList || sendFoundGone;
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const wasGoneRef = useRef(gone);
  const focusNoticeRef = useRef(false);

  // The box goes away when the friend does. Read where focus is now, while the box is still
  // on the page: the notice takes focus only when it was in the box or its buttons.
  if (gone !== wasGoneRef.current) {
    focusNoticeRef.current = gone && !!formRef.current && document.activeElement?.closest('form') === formRef.current;
    wasGoneRef.current = gone;
  }

  const announce = useCallback((text: string) => setAnnouncement((a) => ({ text, key: a.key + 1 })), []);
  const goneNotice = goneText(knownName);

  useEffect(() => setSendFoundGone(false), [listReads]);

  // An old send error does not stay when the box goes or comes back.
  useEffect(() => setSendError(''), [gone]);

  // Say it when the friend leaves the list while the conversation is open.
  useEffect(() => {
    if (gone) announce(goneNotice);
  }, [gone, goneNotice, announce]);

  useLayoutEffect(() => {
    if (gone && focusNoticeRef.current) noticeRef.current?.focus();

    focusNoticeRef.current = false;
  }, [gone]);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const version = versionRef.current;
    loadsRunningRef.current++;

    try {
      const page = await getMessages(hashDomain);

      if (seq !== loadSeqRef.current || version !== versionRef.current) return;

      const known = knownIdsRef.current;
      const fresh = known ? page.messages.filter((m) => m.direction === 'received' && !known.has(m.id)) : [];

      if (fresh.length > 0) announce(`New message from ${nicknameRef.current}`);

      knownIdsRef.current = new Set(page.messages.map((m) => m.id));
      setMessages(page.messages);
      setOlderHidden(page.olderHidden);
      setLoadError('');
    } catch (err) {
      if (seq === loadSeqRef.current) setLoadError(describeError(err, 'Could not load the messages.'));
    } finally {
      loadsRunningRef.current--;
      setLoaded(true);
    }
  }, [hashDomain, announce]);

  useEffect(() => {
    load();

    const timer = setInterval(() => {
      // Skip a tick while a read runs, and while a message is on its way: the server has it
      // as not delivered until the answer comes.
      if (!document.hidden && !sendingRef.current && loadsRunningRef.current === 0) load();
    }, POLL_MS);

    return () => clearInterval(timer);
  }, [load]);

  const stickToBottom = useCallback(() => {
    const scroller = scrollerRef.current;

    if (scroller && atBottomRef.current) scroller.scrollTop = scroller.scrollHeight;
  }, []);

  // Follow new messages, but only when the list is at the bottom.
  useLayoutEffect(stickToBottom, [messages, loaded, stickToBottom]);

  // When the phone keyboard opens, the list gets shorter. Keep it at the bottom if it was there.
  useEffect(() => {
    const scroller = scrollerRef.current;

    if (!scroller || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(stickToBottom);
    observer.observe(scroller);

    return () => observer.disconnect();
  }, [stickToBottom]);

  function handleScroll() {
    const scroller = scrollerRef.current;

    if (!scroller) return;

    atBottomRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= BOTTOM_SLACK_PX;
  }

  async function send() {
    const body = draft;

    if (!body.trim() || sendingRef.current) return;

    sendingRef.current = true;
    // Your own message always brings the list to the bottom.
    atBottomRef.current = true;
    setSending(true);
    setSendError('');

    const slowTimer = setTimeout(() => setSlowSend(true), SLOW_SEND_MS);

    try {
      const message = await sendMessage(hashDomain, body);
      versionRef.current++;
      knownIdsRef.current?.add(message.id);
      setMessages((list) => upsert(list, message));
      // The text stays in the box until the server answers. You may have typed more since.
      setDraft((current) => (current === body ? '' : current));
      announce(message.status === 'delivered' ? 'Delivered' : 'Not delivered');
      reloadFriends();
    } catch (err) {
      if (err instanceof ApiError) {
        // The server did not store it. If you cleared the box, the text comes back.
        setDraft((current) => (current === '' ? body : current));

        if (err.status === 404 && err.code === NOT_A_FRIEND_CODE) {
          // The friend left your friend list. The notice and the status line say so, with no
          // alert of their own. Read the list again, so the page agrees with the server.
          setSendFoundGone(true);
          reloadFriends();
        } else {
          setSendError(sendErrorText(err));
        }
      } else {
        // No answer: the server may have stored it. Read the list, and leave the box alone.
        setSendError('Could not reach your node. Look in the list before you send the message again.');
        load();
      }
    } finally {
      clearTimeout(slowTimer);
      sendingRef.current = false;
      setSending(false);
      setSlowSend(false);
    }
  }

  async function retry(id: string) {
    setRetrying((ids) => withId(ids, id, true));
    setStillNotDelivered((ids) => withId(ids, id, false));

    try {
      const message = await retryMessage(hashDomain, id);
      versionRef.current++;
      setMessages((list) => upsert(list, message));

      if (message.status === 'delivered') {
        announce('Delivered');
        // The Retry button is gone, so focus goes to the box.
        boxRef.current?.focus();
      } else {
        setStillNotDelivered((ids) => withId(ids, id, true));
        announce('Still not delivered');
      }
    } catch (err) {
      setStillNotDelivered((ids) => withId(ids, id, true));
      announce('Still not delivered');

      if (err instanceof ApiError && err.status === 401) setSendError(SIGNED_OUT_TEXT);
    } finally {
      setRetrying((ids) => withId(ids, id, false));
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends. Shift+Enter makes a new line. Enter that ends a word in an input method
    // does neither: Safari gives keyCode 229 for it, other browsers isComposing.
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;

    if (event.key === 'Enter' && !event.shiftKey && !composing) {
      event.preventDefault();
      send();
    }
  }

  const charactersLeft = MAX_MESSAGE_LENGTH - draft.length;

  return (
    <section className="conversation" aria-labelledby="conversation-heading">
      <div className="conversation-header">
        <Link to="/" className="back">
          <span aria-hidden="true">←</span>Friends
        </Link>
        <h2 id="conversation-heading">{nickname}</h2>
      </div>

      <div className="scroller" ref={scrollerRef} onScroll={handleScroll}>
        {!loaded && <p className="note">Loading messages…</p>}
        {olderHidden && <p className="note">Older messages are not shown.</p>}
        {loaded && messages.length === 0 && !loadError && <p className="note">No messages yet. Say hello.</p>}
        <ol className="messages" aria-label={`Messages with ${nickname}`}>
          {messages.map((m) => (
            <MessageItem
              key={m.id}
              message={m}
              nickname={nickname}
              retrying={retrying.has(m.id)}
              stillNotDelivered={stillNotDelivered.has(m.id)}
              canRetry={!gone}
              onRetry={() => retry(m.id)}
            />
          ))}
        </ol>
      </div>

      <p role="status" className="visually-hidden">
        {announcement.text && <span key={announcement.key}>{announcement.text}</span>}
      </p>

      {gone ? (
        <p className="composer gone-note" ref={noticeRef} tabIndex={-1}>
          {goneNotice}
        </p>
      ) : (
        <form
          ref={formRef}
          className="composer"
          aria-label={`Send a message to ${nickname}`}
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          {loadError && (
            <p role="alert" className="composer-note">
              {loadError}
            </p>
          )}
          {sendError && (
            <p role="alert" className="composer-note">
              {sendError}
            </p>
          )}
          <label htmlFor="message-input" className="visually-hidden">
            Message to {nickname}
          </label>
          <textarea
            id="message-input"
            ref={boxRef}
            rows={1}
            value={draft}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder={`Message ${nickname}`}
            enterKeyHint="send"
            aria-describedby="composer-hint"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            // Keep focus in the box, so the phone keyboard stays open after Send.
            onPointerDown={(event) => event.preventDefault()}
          >
            Send
          </button>
          <p className="composer-note" aria-live="polite">
            {draft.length >= COUNT_FROM ? `${charactersLeft} characters left` : ''}
          </p>
          <p className="composer-note">{sending ? (slowSend ? 'Still sending…' : 'Sending…') : ''}</p>
          <p id="composer-hint" className="visually-hidden">
            Enter sends. Shift and Enter make a new line.
          </p>
        </form>
      )}
    </section>
  );
}

/**
 * One message: who wrote it, the text, the time, and for a message that did not reach the friend,
 * why, and a Retry button while the friend is in your friend list.
 *
 * @complexity O(1)
 */
function MessageItem({
  message,
  nickname,
  retrying,
  stillNotDelivered,
  canRetry,
  onRetry,
}: {
  message: Message;
  nickname: string;
  retrying: boolean;
  stillNotDelivered: boolean;
  canRetry: boolean;
  onRetry: () => void;
}) {
  const notDelivered = message.status === 'not_delivered';

  return (
    <li className={`message ${message.direction}${notDelivered ? ' not-delivered' : ''}`}>
      <p className="message-body">
        <span className="visually-hidden">{message.direction === 'sent' ? 'You' : nickname}: </span>
        {message.body}
      </p>
      <p className="message-meta">
        <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
        {notDelivered && (
          <>
            {' · '}
            <strong>Not delivered</strong>{' '}
            {canRetry && (
              <button type="button" onClick={onRetry} disabled={retrying}>
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
            )}
          </>
        )}
      </p>
      {notDelivered && (stillNotDelivered || message.failure) && (
        <p className="message-failure">
          {stillNotDelivered && 'Still not delivered. '}
          {message.failure && FAILURE_TEXT[message.failure]}
        </p>
      )}
    </li>
  );
}
