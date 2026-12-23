import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The file names on the shared volumes. services/wireguard/tunnel.sh uses the same names.
export const SERVER_CONFIG_FILE = 'wg0.conf';
export const DNS_CONFIG_FILE = 'dns.conf';
export const APPLIED_FILE = 'applied';

// wg0.conf holds the node's private key: only its owner (root in both containers) reads it.
const SECRET_FILE_MODE = 0o600;
// dns.conf holds only names and the tunnel address.
const PUBLIC_FILE_MODE = 0o644;
const MS_PER_SECOND = 1000;
// The applied file: the SHA-256 of the applied wg0.conf, and the time in Unix seconds.
const APPLIED_LINE = /^([0-9a-f]{64}) (\d+)\s*$/;

/** The two files that the wireguard container applies. */
export interface TunnelConfigFiles {
  server: string;
  dns: string;
}

/** What the wireguard container last applied, and when it last checked. */
export interface AppliedState {
  /** The SHA-256 (hex) of the wg0.conf text that wg applied. */
  checksum: string;
  checkedAt: Date;
}

/** The owner tunnel's files. Tests pass their own. */
export interface TunnelFileStore {
  /** Write both files. The container applies them within seconds. */
  write(files: TunnelConfigFiles): Promise<void>;
  /** Remove both files. The container then takes wg0 down. */
  remove(): Promise<void>;
  /** Read what the container last applied, or null when it wrote nothing. */
  readApplied(): Promise<AppliedState | null>;
}

/**
 * The SHA-256 of a config text, in hex, as `sha256sum` gives it in tunnel.sh.
 *
 * @complexity O(n) where n is the text length
 */
export function configChecksum(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Write one file so a reader never sees half of it: write a temporary file with its mode,
 * then rename it over the old one.
 *
 * @complexity O(n) where n is the file size
 */
async function writeAtomic(path: string, text: string, mode: number): Promise<void> {
  const temporary = `${path}.tmp`;

  await writeFile(temporary, text, { mode });
  // The mode on writeFile counts only for a new file, so set it again.
  await chmod(temporary, mode);
  await rename(temporary, path);
}

/**
 * Read the applied file, or null when it is missing or not in its format.
 *
 * @complexity O(1)
 */
function parseApplied(text: string): AppliedState | null {
  const match = APPLIED_LINE.exec(text);

  return match ? { checksum: match[1], checkedAt: new Date(Number(match[2]) * MS_PER_SECOND) } : null;
}

/**
 * The tunnel's files on the two shared volumes. The gateway writes the config to one; the
 * wireguard container writes what it applied to the other. The DNS file goes first: the
 * container starts when both exist.
 * Used by the owner tunnel service, and at boot to take the tunnel down when it is off.
 *
 * @complexity O(n) per call, where n is the size of the files
 */
export function createTunnelFileStore(configDir: string, stateDir: string | null): TunnelFileStore {
  const serverPath = join(configDir, SERVER_CONFIG_FILE);
  const dnsPath = join(configDir, DNS_CONFIG_FILE);

  return {
    async write(files) {
      await mkdir(configDir, { recursive: true });
      await writeAtomic(dnsPath, files.dns, PUBLIC_FILE_MODE);
      await writeAtomic(serverPath, files.server, SECRET_FILE_MODE);
    },

    async remove() {
      await rm(serverPath, { force: true });
      await rm(dnsPath, { force: true });
    },

    async readApplied() {
      if (!stateDir) return null;

      try {
        return parseApplied(await readFile(join(stateDir, APPLIED_FILE), 'utf8'));
      } catch {
        return null;
      }
    },
  };
}

// Implementation details exposed for unit testing
export const _test = { parseApplied };
