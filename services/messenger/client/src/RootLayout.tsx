import { Link, Outlet, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { getNode } from './api.ts';
import { FriendsProvider, useFriends } from './friends.tsx';

/**
 * The page frame: the title, the friend list in a nav, and the open conversation in main.
 * On a phone, an open conversation fills the screen and the friend list hides.
 *
 * @complexity O(1)
 */
export function RootLayout() {
  const [nodeName, setNodeName] = useState('');
  const { hashDomain } = useParams({ strict: false });

  useEffect(() => {
    // The messenger server reads the name from the gateway, so this works on the road too.
    getNode()
      .then(({ nickname }) => setNodeName(nickname))
      .catch(() => {
        // The name is only for the title.
      });
  }, []);

  useEffect(() => {
    document.title = nodeName ? `Messenger — ${nodeName} — IDK-Net` : 'Messenger — IDK-Net';
  }, [nodeName]);

  return (
    <FriendsProvider>
      <div className="layout" data-view={hashDomain ? 'conversation' : 'list'}>
        <header className="app-header">
          <h1>Messenger</h1>
          {nodeName && <p>{nodeName}</p>}
        </header>
        <FriendList openHashDomain={hashDomain} />
        <main>
          <Outlet />
        </main>
      </div>
    </FriendsProvider>
  );
}

/**
 * The list of friends, each a link to the conversation, with the newest message under the name.
 *
 * @complexity O(n) where n is the number of friends
 */
function FriendList({ openHashDomain }: { openHashDomain?: string }) {
  const { conversations, loaded, error } = useFriends();

  return (
    <nav aria-labelledby="friends-heading" className="friends">
      <h2 id="friends-heading">Friends</h2>
      {error && <p role="alert">{error}</p>}
      {loaded && !error && conversations.length === 0 && (
        <p>You have no friends on idk-net yet. Add a friend on your node’s admin page.</p>
      )}
      {!loaded && <p>Loading friends…</p>}
      <ul>
        {conversations.map((c) => (
          <li key={c.hashDomain}>
            <Link
              to="/chat/$hashDomain"
              params={{ hashDomain: c.hashDomain }}
              aria-current={c.hashDomain === openHashDomain ? 'page' : undefined}
            >
              <span className="friend-name">{c.nickname}</span>
              {c.lastMessage && (
                <span className="friend-preview">
                  {c.lastMessage.direction === 'sent' ? 'You: ' : ''}
                  {c.lastMessage.body}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
