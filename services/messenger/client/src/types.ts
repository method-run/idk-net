/** Why the friend's node did not take a message. */
export type DeliveryFailure = 'unreachable' | 'no-messenger' | 'refused' | 'busy' | 'blocked';

/** One message, as the messenger server sends it. */
export interface Message {
  id: string;
  friendHashDomain: string;
  direction: 'sent' | 'received';
  status: 'delivered' | 'not_delivered' | 'received';
  failure: DeliveryFailure | null;
  body: string;
  createdAt: string;
}

/** The newest messages with one friend, oldest first, and whether older ones are hidden. */
export interface MessagePage {
  messages: Message[];
  olderHidden: boolean;
}

/** One friend and the newest message with them. */
export interface Conversation {
  nickname: string;
  hashDomain: string;
  lastMessage: Message | null;
}
