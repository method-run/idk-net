import type { Conversation, Message, MessagePage } from './types.ts';

// The gateway serves the messenger at /messenger/ and removes that prefix, so the API is here too.
const API_BASE = import.meta.env.BASE_URL;

// A hash domain is 8 hex characters. Nothing else goes into an API path.
export const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

/** The code on the server's 404 for a send to a node that is not in your friend list. */
export const NOT_A_FRIEND_CODE = 'not-a-friend';

/** What the user sees when the session is gone. */
export const SIGNED_OUT_TEXT = 'You are signed out. Open the messenger from your node again.';

/** The server answered, but not with success. It did not do what was asked. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's own error text, or an empty string. Show it only when no plain text fits. */
    readonly serverText: string,
    /** The server's error code, such as `not-a-friend`, or an empty string. */
    readonly code = '',
  ) {
    super(serverText || `The messenger answered ${status}`);
  }
}

/**
 * Read JSON from the messenger API. Throws ApiError for an answer that is not success, and
 * the fetch error when no answer came.
 * Used by every call in this file.
 *
 * @complexity O(n) where n is response size, plus the round trip
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, init);

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      typeof data.error === 'string' ? data.error : '',
      typeof data.code === 'string' ? data.code : '',
    );
  }

  return response.json();
}

/**
 * The text for a failed call: the signed-out text for 401, else the plain text given.
 *
 * @complexity O(1)
 */
export function describeError(err: unknown, plain: string): string {
  return err instanceof ApiError && err.status === 401 ? SIGNED_OUT_TEXT : plain;
}

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Your node's name, for the page title. @complexity O(1) */
export const getNode = () => request<{ nickname: string }>('node');

/** Your friends, with the newest conversation first. @complexity O(1) */
export const getConversations = () => request<Conversation[]>('conversations');

/** The newest messages with one friend, oldest first. @complexity O(1) */
export const getMessages = (hashDomain: string) => request<MessagePage>(`conversations/${hashDomain}/messages`);

/** Send a message. The answer says if the friend's node got it. @complexity O(1) */
export const sendMessage = (hashDomain: string, body: string) =>
  request<Message>(`conversations/${hashDomain}/messages`, postJson({ body }));

/** Send a message that was not delivered again. @complexity O(1) */
export const retryMessage = (hashDomain: string, id: string) =>
  request<Message>(`conversations/${hashDomain}/messages/${id}/retry`, postJson({}));
