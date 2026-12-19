// The node's CA for the apps you add on the Services page. The gateway's egress door shows
// each app a certificate signed by this CA, so the app must trust it. The gateway writes
// the CA certificate, and nothing else, to a volume that the apps mount read-only. The
// file also holds the next CA once you prepare one, so an app that restarts before the
// switch keeps working after it.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IdentityService } from '../identity/service.js';

// The apps point SSL_CERT_FILE at this file, and SSL_CERT_DIR at its folder
// (services/gotosocial/docker-compose.yml).
const CA_FILE_NAME = 'ca.pem';
// New copies are written here first. An app reads every file in the folder, but no
// sub-folder, so it never reads half a copy.
const STAGING_DIR_NAME = '.staging';

interface Log {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface AppsCaFile {
  /**
   * Write the file if the CAs changed. Never throws. Calls run one at a time, so the
   * last call always writes what the database holds at that time.
   *
   * @complexity O(1), plus two database reads and one file read
   */
  write(): Promise<void>;
}

/**
 * Keep the apps' copy of the node's CA in step with the stored CAs. Used by the entry
 * point at boot and after each connectivity check, and by the identity routes when you
 * prepare, cancel, or switch to a new CA.
 *
 * @complexity O(1) per call, plus two database reads and one file read
 */
export function createAppsCaFile(options: {
  /** The folder on the apps' CA volume. */
  dir: string;
  identityService: Pick<IdentityService, 'getCustomCaCert' | 'getNextCaCert'>;
  log: Log;
}): AppsCaFile {
  const { dir, identityService, log } = options;
  const path = join(dir, CA_FILE_NAME);

  const staging = join(dir, STAGING_DIR_NAME);
  // Each write waits for the one before, so an old read can not land after a new one.
  let queue: Promise<void> = Promise.resolve();

  async function writeNow(): Promise<void> {
    try {
      const pems = [await identityService.getCustomCaCert(), await identityService.getNextCaCert()];
      const content = pems.filter((pem): pem is string => !!pem).join('\n');

      if (!content) return;

      if ((await readFile(path, 'utf8').catch(() => null)) === content) return;

      // Write a copy, then swap it in, so a reader sees the old file or the new one.
      const copy = join(staging, `${randomUUID()}.pem`);
      await mkdir(staging, { recursive: true });
      await writeFile(copy, content, { mode: 0o644 });
      await rename(copy, path);
      log.info({ path }, 'tls: wrote the node CA for apps');
    } catch (err) {
      log.error({ err, path }, 'tls: could not write the node CA for apps');
    }
  }

  return {
    write() {
      queue = queue.then(writeNow);
      return queue;
    },
  };
}
