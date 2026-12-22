import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { createAppRouter } from '../router.tsx';
import type { DeliveryFailure, Message } from '../types.ts';

const FRIEND = { nickname: 'December-B', hashDomain: '4bb06f8e' };
const BOX_NAME = `Message to ${FRIEND.nickname}`;

function message(
  id: string,
  direction: Message['direction'],
  body: string,
  minute: number,
  status?: Message['status'],
  failure: DeliveryFailure | null = null,
): Message {
  return {
    id,
    friendHashDomain: FRIEND.hashDomain,
    direction,
    status: status ?? (direction === 'sent' ? 'delivered' : 'received'),
    failure,
    body,
    createdAt: new Date(Date.UTC(2026, 11, 21, 12, minute)).toISOString(),
  };
}

function reply(body: unknown, status = 200): Response {
  return { ok: status < 300, status, json: async () => body } as unknown as Response;
}

/** A promise that the test settles by hand, to hold an answer back. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

let messages: Message[];
// The friend list that the server gives. Tests take the friend out to block them.
let friends: Array<typeof FRIEND>;
// When true, a read of the friend list fails.
let friendsFail: boolean;
// While set, a read of the friend list waits for it.
let friendsGate: Promise<void> | null;
let olderHidden: boolean;
let posts: Array<{ url: string; body: unknown }>;
let reads: number;
// What the server does with a send or a retry. Tests change it.
let onSend: (body: string) => Promise<Response>;
let onRetry: (id: string) => Promise<Response>;
let onRead: () => Promise<Response>;

beforeEach(() => {
  messages = [];
  friends = [FRIEND];
  friendsFail = false;
  friendsGate = null;
  olderHidden = false;
  posts = [];
  reads = 0;
  onSend = async (body) => {
    const sent = message(`sent-${posts.length}`, 'sent', body, 59);
    messages.push(sent);

    return reply(sent, 201);
  };
  onRetry = async (id) => reply({ ...messages.find((m) => m.id === id)!, status: 'delivered', failure: null });
  onRead = async () => reply({ messages: [...messages], olderHidden });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/node')) return reply({ nickname: 'November-A' });

      if (url.endsWith('/conversations')) {
        if (friendsGate) await friendsGate;

        if (friendsFail) return reply({ error: 'Failed to read the friends list' }, 502);

        return reply(friends.map((f) => ({ ...f, lastMessage: messages[messages.length - 1] ?? null })));
      }

      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posts.push({ url, body });

        if (url.endsWith('/retry')) {
          const parts = url.split('/');

          return onRetry(parts[parts.length - 2]);
        }

        return onSend(body.body);
      }

      if (url.endsWith('/messages')) {
        reads++;

        return onRead();
      }

      return reply({ error: 'Not found' }, 404);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openConversation(hashDomain = FRIEND.hashDomain) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/messenger/chat/${hashDomain}`] }));
  render(<RouterProvider router={router} />);

  return screen.findByRole('list', { name: `Messages with ${FRIEND.nickname}` });
}

const box = () => screen.getByRole('textbox', { name: BOX_NAME });
const status = () => screen.getByRole('status');

/** Fake timers that still move with real time, so findBy and userEvent work. */
function useFakeClock() {
  vi.useFakeTimers({ shouldAdvanceTime: true });

  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

test('shows messages in time order, with the newest last', async () => {
  messages = [
    message('a', 'received', 'First, from the friend', 1),
    message('b', 'sent', 'Second, from you', 2),
    message('c', 'received', 'Third, the newest', 3),
  ];

  const list = await openConversation();

  await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
  const items = within(list).getAllByRole('listitem');
  expect(items[0]).toHaveTextContent('First, from the friend');
  expect(items[2]).toHaveTextContent('Third, the newest');
  // The list is not a live region: one status line says what changed.
  expect(list).not.toHaveAttribute('aria-live');
});

test('says when older messages are not shown', async () => {
  messages = [message('a', 'received', 'Hi', 1)];
  olderHidden = true;

  await openConversation();

  expect(await screen.findByText('Older messages are not shown.')).toBeInTheDocument();
});

test('your messages and the friend’s messages look different, and each has a time', async () => {
  messages = [message('a', 'received', 'Hi', 1), message('b', 'sent', 'Hello', 2)];

  const list = await openConversation();

  await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
  const [theirs, yours] = within(list).getAllByRole('listitem');
  expect(theirs).toHaveClass('received');
  expect(theirs).toHaveTextContent('December-B: Hi');
  expect(yours).toHaveClass('sent');
  expect(yours).toHaveTextContent('You: Hello');
  expect(yours.querySelector('time')).toHaveAttribute('dateTime', messages[1].createdAt);
});

test('the message box is in a labelled form after the messages, at the bottom of the view', async () => {
  const list = await openConversation();

  const form = screen.getByRole('form', { name: `Send a message to ${FRIEND.nickname}` });
  expect(within(form).getByRole('button', { name: 'Send' })).toBeInTheDocument();
  expect(list.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(form.closest('main')).toBeInTheDocument();
  expect(box().closest('form')).toBe(form);
  expect(box()).toHaveAttribute('maxLength', '4000');
});

test('the view opens at the bottom of the messages', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000);
  messages = [message('a', 'received', 'Hi', 1)];

  const list = await openConversation();

  await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
  expect(list.closest('.scroller')!.scrollTop).toBe(1000);
});

test('Enter sends the message, and the box keeps focus', async () => {
  const user = userEvent.setup();
  const list = await openConversation();

  await user.type(box(), 'Hello there{Enter}');

  await waitFor(() => expect(within(list).getByText('Hello there')).toBeInTheDocument());
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toEqual({ body: 'Hello there' });
  expect(box()).toHaveValue('');
  expect(box()).toHaveFocus();
});

test('Shift+Enter makes a new line and does not send', async () => {
  const user = userEvent.setup();
  await openConversation();

  await user.type(box(), 'Line one{Shift>}{Enter}{/Shift}Line two');

  expect(box()).toHaveValue('Line one\nLine two');
  expect(posts).toHaveLength(0);

  await user.click(screen.getByRole('button', { name: 'Send' }));

  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body).toEqual({ body: 'Line one\nLine two' });
});

test('Enter that ends a word in an input method does not send (Safari gives keyCode 229)', async () => {
  const user = userEvent.setup();
  await openConversation();
  await user.type(box(), 'こんにちは');

  const event = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
  act(() => {
    box().dispatchEvent(event);
  });

  expect(posts).toHaveLength(0);
  expect(event.defaultPrevented).toBe(false);
});

test('Enter in an empty box sends nothing', async () => {
  const user = userEvent.setup();
  await openConversation();

  await user.type(box(), '   {Enter}');

  expect(posts).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
});

test('the text stays in the box until the server answers, and text you add meanwhile stays', async () => {
  const answer = deferred<Response>();
  onSend = () => answer.promise;
  const user = userEvent.setup();
  const list = await openConversation();

  await user.type(box(), 'First{Enter}');

  expect(box()).toHaveValue('First');
  expect(await screen.findByText('Sending…')).toBeInTheDocument();

  await user.type(box(), ' and more');
  await act(async () => answer.resolve(reply(message('s1', 'sent', 'First', 59), 201)));

  await waitFor(() => expect(within(list).getByText('First')).toBeInTheDocument());
  expect(box()).toHaveValue('First and more');
});

test('"Sending…" becomes "Still sending…" after 5 seconds', async () => {
  const user = useFakeClock();
  const answer = deferred<Response>();
  onSend = () => answer.promise;
  await openConversation();

  await user.type(box(), 'Slow{Enter}');
  expect(await screen.findByText('Sending…')).toBeInTheDocument();

  await act(async () => vi.advanceTimersByTime(5_000));

  expect(screen.getByText('Still sending…')).toBeInTheDocument();
  await act(async () => answer.resolve(reply(message('s1', 'sent', 'Slow', 59), 201)));
});

test('when the server refuses a send, the text stays and a plain message says why', async () => {
  onSend = async () => reply({ error: 'relation does not exist' }, 500);
  const user = userEvent.setup();
  await openConversation();

  await user.type(box(), 'Keep me{Enter}');

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the message.');
  expect(box()).toHaveValue('Keep me');
});

test('when the session is gone, the page says how to sign in again', async () => {
  onSend = async () => reply({ error: 'Unauthorized' }, 401);
  const user = userEvent.setup();
  await openConversation();

  await user.type(box(), 'Hi{Enter}');

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'You are signed out. Open the messenger from your node again.',
  );
});

test('when no answer comes, the page reads the messages again and leaves the box alone', async () => {
  onSend = async () => {
    // The server stored it, but the answer was lost.
    messages.push(message('s1', 'sent', 'Did it go?', 59));
    throw new TypeError('Failed to fetch');
  };
  const user = userEvent.setup();
  const list = await openConversation();
  const readsBefore = reads;

  await user.type(box(), 'Did it go?{Enter}');

  await waitFor(() => expect(within(list).getByText('Did it go?')).toBeInTheDocument());
  expect(reads).toBeGreaterThan(readsBefore);
  expect(box()).toHaveValue('Did it go?');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not reach your node.');
});

test('a message that did not reach the friend says why, and Retry sends it again', async () => {
  messages = [message('m1', 'sent', 'Are you there?', 1, 'not_delivered', 'unreachable')];
  const user = userEvent.setup();

  const list = await openConversation();

  const item = (await within(list).findByText('Not delivered')).closest('li')!;
  expect(item).toHaveClass('not-delivered');
  expect(item).toHaveTextContent("Your friend's node did not answer.");

  await user.click(within(list).getByRole('button', { name: 'Retry' }));

  await waitFor(() => expect(within(list).queryByText('Not delivered')).not.toBeInTheDocument());
  expect(posts.map((p) => p.url)).toEqual([`/conversations/${FRIEND.hashDomain}/messages/m1/retry`]);
  expect(posts[0].body).toEqual({});
  expect(box()).toHaveFocus();
  expect(status()).toHaveTextContent('Delivered');
});

test.each<[DeliveryFailure, string]>([
  ['no-messenger', 'Your friend has no messenger.'],
  ['refused', "Your friend's node refused the message."],
  ['busy', "Your friend's node is busy. Try again soon."],
  ['blocked', 'You blocked this friend.'],
])('a failure of %s shows its reason in plain words', async (failure, text) => {
  messages = [message('m1', 'sent', 'Hi', 1, 'not_delivered', failure)];

  const list = await openConversation();

  expect(await within(list).findByText(text)).toBeInTheDocument();
});

test('a Retry that fails again says "Still not delivered."', async () => {
  messages = [message('m1', 'sent', 'Hello?', 1, 'not_delivered', 'unreachable')];
  onRetry = async () => reply(messages[0]);
  const user = userEvent.setup();
  const list = await openConversation();

  await user.click(await within(list).findByRole('button', { name: 'Retry' }));

  expect(await within(list).findByText(/Still not delivered\./)).toBeInTheDocument();
  expect(status()).toHaveTextContent('Still not delivered');
});

test('a new message to a friend who is away shows Not delivered with a Retry button', async () => {
  onSend = async (body) => {
    const sent = message('s1', 'sent', body, 59, 'not_delivered', 'busy');
    messages.push(sent);

    return reply(sent, 201);
  };
  const user = userEvent.setup();
  const list = await openConversation();

  await user.type(box(), 'Hello?{Enter}');

  const item = (await within(list).findByText('Hello?')).closest('li')!;
  expect(item).toHaveTextContent('Not delivered');
  expect(within(item).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  expect(status()).toHaveTextContent('Not delivered');
});

test('the status line says nothing on the first read, then names a new message from the friend', async () => {
  useFakeClock();
  messages = [message('a', 'received', 'Old news', 1)];
  const list = await openConversation();
  await within(list).findByText('Old news');

  expect(status()).toHaveTextContent('');

  messages.push(message('b', 'received', 'Fresh', 2));
  await act(async () => vi.advanceTimersByTime(3_000));

  await within(list).findByText('Fresh');
  expect(status()).toHaveTextContent('New message from December-B');
});

test('a poll tick waits while a read runs, and only the newest read counts', async () => {
  useFakeClock();
  const list = await openConversation();
  await waitFor(() => expect(reads).toBe(1));

  const slow = deferred<Response>();
  onRead = () => slow.promise;
  await act(async () => vi.advanceTimersByTime(3_000));
  expect(reads).toBe(2);

  // The read is still open, so the next ticks do not start another.
  await act(async () => vi.advanceTimersByTime(9_000));
  expect(reads).toBe(2);

  await act(async () => slow.resolve(reply({ messages: [message('x', 'received', 'Late', 5)], olderHidden: false })));
  expect(await within(list).findByText('Late')).toBeInTheDocument();
});

test('a read that started before a send ended does not hide the sent message', async () => {
  const user = useFakeClock();
  const list = await openConversation();
  await waitFor(() => expect(reads).toBe(1));

  // The send's own answer comes first; the older read's answer comes after it.
  const oldRead = deferred<Response>();
  onRead = () => oldRead.promise;
  await act(async () => vi.advanceTimersByTime(3_000));
  onRead = async () => reply({ messages: [...messages], olderHidden: false });

  await user.type(box(), 'Mine{Enter}');
  await within(list).findByText('Mine');

  await act(async () => oldRead.resolve(reply({ messages: [], olderHidden: false })));

  expect(within(list).getByText('Mine')).toBeInTheDocument();
});

test('a load error shows above the box, with no "Say hello"', async () => {
  onRead = async () => reply({ error: 'boom' }, 500);

  await openConversation();

  const form = screen.getByRole('form', { name: `Send a message to ${FRIEND.nickname}` });
  expect(await within(form).findByRole('alert')).toHaveTextContent('Could not load the messages.');
  expect(screen.queryByText('No messages yet. Say hello.')).not.toBeInTheDocument();
});

test('the box counts the characters left near the limit', async () => {
  const user = userEvent.setup();
  await openConversation();

  await user.click(box());
  await user.paste('x'.repeat(3800));

  expect(screen.getByText('200 characters left')).toBeInTheDocument();
});

test('an address that is not a hash domain reads nothing', async () => {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/messenger/chat/..%2Fadmin'] }));
  render(<RouterProvider router={router} />);

  expect(await screen.findByRole('heading', { name: 'No such friend' })).toBeInTheDocument();
  expect(reads).toBe(0);
});

test('the friend list is a nav, with a link to each conversation', async () => {
  await openConversation();

  const nav = screen.getByRole('navigation', { name: 'Friends' });
  const link = await within(nav).findByRole('link', { name: /December-B/ });
  expect(link).toHaveAttribute('href', `/messenger/chat/${FRIEND.hashDomain}`);
  expect(link).toHaveAttribute('aria-current', 'page');
});

const GONE_TEXT = `${FRIEND.nickname} is no longer your friend.`;
// The notice in place of the box. The status line says the same words.
const findNotice = (text = GONE_TEXT) => screen.findByText(text, { selector: '.gone-note' });
const queryNotice = () => document.querySelector('.gone-note');
const notFriendReply = () => reply({ error: 'This is not one of your friends', code: 'not-a-friend' }, 404);

/** Let the friend list be read again, as it is every 10 seconds. */
const nextFriendRead = () => act(async () => vi.advanceTimersByTime(10_000));

test('when you block a friend while the conversation is open, a notice takes the place of the box', async () => {
  useFakeClock();
  messages = [message('a', 'received', 'Before the block', 1)];
  const list = await openConversation();
  expect(box()).toBeInTheDocument();

  friends = [];
  await nextFriendRead();

  expect(await findNotice()).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(within(list).getByText('Before the block')).toBeInTheDocument();
  expect(status()).toHaveTextContent(GONE_TEXT);
});

test('when the friend comes back, the box comes back, and the notice does not keep focus', async () => {
  useFakeClock();
  await openConversation();
  box().focus();

  friends = [];
  await nextFriendRead();
  expect(await findNotice()).toHaveFocus();

  friends = [FRIEND];
  await nextFriendRead();

  expect(await screen.findByRole('textbox', { name: BOX_NAME })).toBeInTheDocument();
  expect(queryNotice()).toBeNull();
  expect(box()).not.toHaveFocus();
});

test('the notice takes focus only when focus was in the message box', async () => {
  useFakeClock();
  await openConversation();
  const back = screen.getByRole('link', { name: /Friends/ });
  back.focus();

  friends = [];
  await nextFriendRead();

  expect(await findNotice()).not.toHaveFocus();
  expect(back).toHaveFocus();
});

test('a message that did not reach a friend who is gone has no Retry button', async () => {
  useFakeClock();
  messages = [message('m1', 'sent', 'Hello?', 1, 'not_delivered', 'refused')];
  const list = await openConversation();
  expect(await within(list).findByRole('button', { name: 'Retry' })).toBeInTheDocument();

  friends = [];
  await nextFriendRead();
  await findNotice();

  expect(within(list).getByText('Hello?')).toBeInTheDocument();
  expect(within(list).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
});

test('a send refused because the friend is gone shows the notice at once, with no extra alert', async () => {
  const listRead = deferred<void>();
  onSend = async () => {
    friends = [];
    // The friend list read after the send waits, so the test sees the page before it ends.
    friendsGate = listRead.promise;

    return notFriendReply();
  };
  const user = userEvent.setup();
  await openConversation();

  await user.type(box(), 'Still there?{Enter}');

  expect(await findNotice()).toHaveFocus();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(status()).toHaveTextContent(GONE_TEXT);

  await act(async () => listRead.resolve());
  expect(queryNotice()).not.toBeNull();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('a 404 that is not the "not one of your friends" answer says only that the send failed', async () => {
  onSend = async () => reply({ error: 'Not found' }, 404);
  const user = userEvent.setup();
  await openConversation();

  await user.type(box(), 'Hi{Enter}');

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the message.');
  expect(queryNotice()).toBeNull();
});

test('an old send error goes away when the box goes and comes back', async () => {
  const user = useFakeClock();
  onSend = async () => reply({ error: 'relation does not exist' }, 500);
  await openConversation();
  await user.type(box(), 'Hi{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the message.');

  friends = [];
  await nextFriendRead();
  await findNotice();
  friends = [FRIEND];
  await nextFriendRead();

  await screen.findByRole('textbox', { name: BOX_NAME });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('a conversation with a node whose name the page never had says it is not one of your friends', async () => {
  friends = [];
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/messenger/chat/${FRIEND.hashDomain}`] }));
  render(<RouterProvider router={router} />);

  expect(await findNotice('This node is not one of your friends.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

test('when the first read of the friend list fails, the box stays and no notice shows', async () => {
  friendsFail = true;
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/messenger/chat/${FRIEND.hashDomain}`] }));
  render(<RouterProvider router={router} />);

  expect(await screen.findByRole('textbox')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('Could not load your friends.')).toBeInTheDocument());
  expect(queryNotice()).toBeNull();
});

test('a failed read of the friend list after a block keeps the notice, and does not bring back the box', async () => {
  useFakeClock();
  messages = [message('m1', 'sent', 'Hello?', 1, 'not_delivered', 'refused')];
  const list = await openConversation();

  friends = [];
  await nextFriendRead();
  await findNotice();

  friendsFail = true;
  await nextFriendRead();

  expect(queryNotice()).not.toBeNull();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(within(list).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
});
