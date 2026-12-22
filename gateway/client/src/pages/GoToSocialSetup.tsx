import { useEffect, useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { useTitle } from '../hooks/useTitle.ts';
import { HEALTH_POLL_MS, useServiceHealth, type ServiceHealth } from '../hooks/useServiceHealth.ts';
import {
  accountCommand,
  restartCommand,
  appsUrl,
  backupCommand,
  hostsCommand,
  logsCommand,
  removeCommand,
  restoreCommand,
  SERVICE_NAME_PATTERN,
  startCommand,
  unhostsCommand,
  webSignInUrl,
  type GoToSocialDescription,
} from '../lib/gotosocial-setup.ts';
import { CommandBlock } from './CommandBlock.tsx';
import { ServicesBreadcrumb } from './ServicesBreadcrumb.tsx';

const HTTPS_PORT = 443;
const POLL_SECONDS = HEALTH_POLL_MS / 1000;

const STATUS_TEXT: Record<ServiceHealth, string> = {
  checking: 'Checking…',
  waiting: `Waiting for the app to start. This page checks every ${POLL_SECONDS} seconds.`,
  running: 'Running',
};

type Load =
  { kind: 'loading' } | { kind: 'ready'; app: GoToSocialDescription } | { kind: 'missing' } | { kind: 'error' };

/**
 * Load one GoToSocial app's description from the node. A name that is not a service name
 * is never sent, and the node answers 404 for any name that is not a GoToSocial app.
 */
function useGoToSocialApp(name: string): Load {
  const valid = SERVICE_NAME_PATTERN.test(name);
  const [load, setLoad] = useState<Load>(valid ? { kind: 'loading' } : { kind: 'missing' });

  useEffect(() => {
    if (!valid) return;

    let cancelled = false;

    fetch(`/services/apps/gotosocial/${encodeURIComponent(name)}`)
      .then(async (res) => {
        if (cancelled) return;

        if (res.status === 404) setLoad({ kind: 'missing' });
        else if (!res.ok) setLoad({ kind: 'error' });
        else setLoad({ kind: 'ready', app: await res.json() });
      })
      .catch(() => {
        if (!cancelled) setLoad({ kind: 'error' });
      });

    return () => {
      cancelled = true;
    };
  }, [name, valid]);

  return load;
}

/**
 * The setup page for one GoToSocial app: the commands to copy, and the app's status. The
 * page asks the node every few seconds while it is open, and stops when the app and its
 * web client both answer.
 */
export function GoToSocialSetup() {
  const { name } = useParams({ from: '/services/$name/setup' });
  const load = useGoToSocialApp(name);
  const app = load.kind === 'ready' ? load.app : null;
  const { status, slow } = useServiceHealth(app ? [app.service, app.webService] : null);

  useTitle(`Set up ${name}`);

  return (
    <>
      <ServicesBreadcrumb current={`Set up ${name}`} />

      <h1>Set up {name}</h1>

      <p role="status">{app ? STATUS_TEXT[status] : load.kind === 'loading' ? 'Loading…' : ''}</p>

      {load.kind === 'missing' && (
        <p role="alert">
          No GoToSocial app named {name}. <Link to="/services">Back to Services</Link>
        </p>
      )}

      {load.kind === 'error' && <p role="alert">Could not reach your node.</p>}

      {app && <SetupSteps app={app} running={status === 'running'} slow={slow} />}
    </>
  );
}

/**
 * The page for one app that the node described: its name, its links while it runs, the
 * steps to set it up, and the commands to back it up, restore it, and remove it.
 *
 * @complexity O(1)
 */
function SetupSteps({ app, running, slow }: { app: GoToSocialDescription; running: boolean; slow: boolean }) {
  return (
    <>
      <p>
        Your app&apos;s name is <strong>{app.appHost}</strong>.
      </p>

      {app.appsPort !== HTTPS_PORT && (
        <p role="note">
          This node uses port {app.appsPort} for apps, not 443. GoToSocial writes its own links with no port, so some of
          its links do not work here. Use port 443 for an app that you keep.
        </p>
      )}

      {running && (
        <p>
          <a href={webSignInUrl(app)} target="_blank" rel="noopener noreferrer">
            Open Phanpy and sign in
          </a>{' '}
          ·{' '}
          <a href={appsUrl(app.appHost, app.appsPort)} target="_blank" rel="noopener noreferrer">
            Open GoToSocial
          </a>
        </p>
      )}

      {slow && !running && (
        <>
          <p>The app has not answered for 2 minutes. To see why, run this on your node&apos;s computer:</p>
          <CommandBlock label="logs command" command={logsCommand(app)} />
        </>
      )}

      <SetUpTheApp app={app} />

      <BackUpRestoreRemove app={app} />
    </>
  );
}

/**
 * The four numbered steps to set up one app, each with a command to copy. The account step
 * shows its command after you type a user name.
 *
 * @complexity O(1)
 */
function SetUpTheApp({ app }: { app: GoToSocialDescription }) {
  const [username, setUsername] = useState('');
  const account = accountCommand(app, username);

  return (
    <section>
      <h2>Set up the app</h2>
      <p>Do these steps one time, in this order.</p>
      <ol>
        <li>
          <h3>Let this computer find the app</h3>
          <p>
            Run this once in Terminal on the computer you use. It adds both names to the hosts file. If you run it
            again, remove the old lines from <code>/etc/hosts</code> first.
            {!app.lanIp && ' The node does not know its home address, so this works only on the node’s own computer.'}
          </p>
          <CommandBlock label="hosts command" command={hostsCommand(app)} />
        </li>

        <li>
          <h3>Start the app</h3>
          <p>Run this in the idk-net folder on your node&apos;s computer. The first start takes a minute.</p>
          <CommandBlock label="start command" command={startCommand(app)} />
        </li>

        <li>
          <h3>Make your account</h3>
          <div>
            <label htmlFor="gts-user">Your user name</label>
            <input
              id="gts-user"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              aria-describedby="gts-user-rule"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <p id="gts-user-rule">Use lower-case letters, digits, and underscores.</p>
          </div>
          {account ? (
            <>
              <p>
                When the app is running, run this on your node&apos;s computer. It asks for your password and does not
                keep it. GoToSocial wants a long password.
              </p>
              <CommandBlock label="account command" command={account} />
            </>
          ) : (
            <p>Type your user name to see the command.</p>
          )}
        </li>

        <li>
          <h3>Sign in</h3>
          <p>
            When the app is running, a link to Phanpy shows at the top of this page. Open it, and sign in with your user
            name and password.
          </p>
        </li>

        <li>
          <h3>Post twice, then restart the app</h3>
          <p>
            GoToSocial 0.22.6 has a bug: when your home feed holds exactly one post, it hides every new post from it,
            also the posts of friends you follow. The posts are saved, and your profile page shows them. Write two
            posts, then run this on your node&apos;s computer once. After that, new posts show in your home feed.
          </p>
          <CommandBlock label="restart command" command={restartCommand(app)} />
        </li>
      </ol>
    </section>
  );
}

/**
 * The commands to back up, restore, and remove one app, each closed until you open it.
 *
 * @complexity O(1)
 */
function BackUpRestoreRemove({ app }: { app: GoToSocialDescription }) {
  return (
    <section>
      <h2>Back up, restore, or remove the app</h2>

      <details>
        <summary>Back up the app</summary>
        <p>
          Run this in Terminal on your node&apos;s computer, in a folder in your home folder, so Docker can use it. It
          saves the app&apos;s posts, accounts, and media to one file, named{' '}
          <code>{app.service}-YYYY-MM-DD-HHMMSS.tar.gz</code> with the date and time. The app stops for a few seconds
          while it copies. Keep the file somewhere other than the node&apos;s computer.
        </p>
        <CommandBlock label="backup command" command={backupCommand(app)} />
      </details>

      <details>
        <summary>Restore the app</summary>
        <p>
          Run this in the folder that holds your backups. It puts back the newest backup of this app, by the date in its
          name. It first deletes everything the app has now, including posts made after the backup. Sign-ins made after
          the backup end too, so sign in to the web client again. If the app is gone, run the start command first.
        </p>
        <p>
          A backup works only for this app&apos;s name, <strong>{app.appHost}</strong>. The name comes from your node
          key, and the node key has no backup yet, so keep the node&apos;s data safe too.
        </p>
        <CommandBlock label="restore command" command={restoreCommand(app)} />
      </details>

      <details>
        <summary>Remove the app</summary>
        <p>
          Run these commands first, then choose Remove on the Services page. This page goes away with the app. Remove on
          the Services page stops the node from sending the name to the app, but the containers and the app&apos;s data
          stay. This command deletes them, and the web client&apos;s image. The data is gone for good.
        </p>
        <CommandBlock label="remove command" command={removeCommand(app)} />
        <p>
          Then, on each computer where you ran the hosts command, run this to take the two names out of the hosts file.
          It copies the file to <code>/etc/hosts.bak</code> first, in place of the last copy.
        </p>
        <CommandBlock label="hosts clean-up command" command={unhostsCommand(app)} />
      </details>
    </section>
  );
}
