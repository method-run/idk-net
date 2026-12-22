import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { describeError, getConversations } from './api.ts';
import type { Conversation } from './types.ts';

// The friend list shows each friend's newest message, so it reads the list again now and then.
const LIST_POLL_MS = 10_000;

interface FriendsState {
  conversations: Conversation[];
  loaded: boolean;
  error: string;
  /** How many reads of the list worked. A page that had one good read can say that a friend left. */
  goodReads: number;
  reload: () => Promise<void>;
}

const FriendsContext = createContext<FriendsState>({
  conversations: [],
  loaded: false,
  error: '',
  goodReads: 0,
  reload: async () => {},
});

/**
 * Hold the friend list for the whole page: the nav and the conversation both read it.
 * Reads it at once, then every LIST_POLL_MS while the page is in view.
 *
 * @complexity O(n) per read, where n is the number of friends
 */
export function FriendsProvider({ children }: { children: React.ReactNode }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [goodReads, setGoodReads] = useState(0);

  const reload = useCallback(async () => {
    try {
      setConversations(await getConversations());
      setGoodReads((n) => n + 1);
      setError('');
    } catch (err) {
      setError(describeError(err, 'Could not load your friends.'));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    reload();

    const timer = setInterval(() => {
      if (!document.hidden) reload();
    }, LIST_POLL_MS);

    return () => clearInterval(timer);
  }, [reload]);

  return (
    <FriendsContext.Provider value={{ conversations, loaded, error, goodReads, reload }}>
      {children}
    </FriendsContext.Provider>
  );
}

/** The friend list and a way to read it again. @complexity O(1) */
export const useFriends = () => useContext(FriendsContext);
