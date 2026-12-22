/** `delivered` and `not_delivered` are for messages you sent; `received` is for messages a friend sent. */
export type MessageStatus = 'delivered' | 'not_delivered' | 'received';

/**
 * Why the friend's node did not take a message.
 * `unreachable`: no answer, a timeout, or 502. `no-messenger`: 404. `refused`: 401, 403, or another 4xx.
 * `busy`: 429 or 503. `blocked`: your own gateway answered 403 because you blocked the friend.
 */
export type DeliveryFailure = 'unreachable' | 'no-messenger' | 'refused' | 'busy' | 'blocked';

/** One message in a conversation, as the messenger stores it. */
export interface Message {
  id: string;
  friendHashDomain: string;
  direction: 'sent' | 'received';
  status: MessageStatus;
  /** Why the last delivery failed. Null when the message is delivered or received. */
  failure: DeliveryFailure | null;
  body: string;
  peerPublicKey: string | null;
  createdAt: Date;
}

/**
 * Database adapter for messages.
 * Keeps Drizzle queries behind an interface that tests can mock.
 * Implemented by createMessengerDb.
 *
 * @complexity N/A (interface)
 */
export interface MessengerDb {
  /** The newest `limit` messages with one friend, oldest first. */
  listMessages(friendHashDomain: string, limit: number): Promise<Message[]>;
  /** The newest message of each conversation. */
  latestMessages(): Promise<Message[]>;
  /** Store a message you send, as not delivered. */
  createSent(friendHashDomain: string, body: string): Promise<Message>;
  /** A message you sent to this friend, or null. */
  getSent(friendHashDomain: string, id: string): Promise<Message | null>;
  /** Set the status and the failure reason. Null when no message has the id. */
  setStatus(id: string, status: MessageStatus, failure: DeliveryFailure | null): Promise<Message | null>;
  /** Store a friend's message. The same remoteId from the same friend returns the first copy. */
  createReceived(friendHashDomain: string, peerPublicKey: string, remoteId: string, body: string): Promise<Message>;
  /** Delete the oldest messages with one friend, so that at most `keep` stay. */
  trimConversation(friendHashDomain: string, keep: number): Promise<void>;
}
