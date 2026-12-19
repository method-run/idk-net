// @vitest-environment node
// Run the backup and restore commands in a real shell, with a stub `docker` that runs the
// container's `tar` or `sh` on the host: /backup is the current folder, and the app's
// storage is a temporary folder. So the tests check what the commands do, not only their text.
import { test, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupCommand, restoreCommand, type GoToSocialDescription } from './gotosocial-setup.ts';

const APP: GoToSocialDescription = {
  service: 'social',
  webService: 'social-web',
  appHost: 'social.5cfb2ca8.idknet',
  webHost: 'social-web.5cfb2ca8.idknet',
  project: 'idk-apps-social',
  container: 'idk-apps-social-gotosocial-1',
  composeFile: 'services/gotosocial/docker-compose.yml',
  composeService: 'gotosocial',
  appsNetwork: 'idk-apps',
  gatewayIp: '10.10.100.10',
  dnsIp: '10.10.100.2',
  appsPort: 443,
  lanIp: null,
};

// Logs each call. `run` maps the container paths to the test folders and runs the
// entrypoint on the host. DOCKER_RUN_FAIL=1 makes `run` fail.
const STUB_DOCKER = `#!/bin/bash
echo "$*" >> "$LOG"
case "$1" in
  inspect) echo img ;;
  stop|start) echo "$2" ;;
  run)
    [ "\${DOCKER_RUN_FAIL:-}" = 1 ] && exit 1
    shift
    ep=""
    while [ "$1" != img ]; do [ "$1" = --entrypoint ] && ep=$2; shift; done
    shift
    args=()
    for a in "$@"; do
      a=\${a//\\/backup/$PWD}
      a=\${a//\\/gotosocial\\/storage/$STORAGE}
      args+=("$a")
    done
    exec "$ep" "\${args[@]}" ;;
esac
`;

let root: string;
let backups: string;
let storage: string;
let log: string;
let bin: string;

/** Run one command in bash in the backups folder, and return what it printed. */
function run(command: string, env: Record<string, string> = {}): string {
  return execFileSync('bash', ['-c', command], {
    cwd: backups,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG: log, STORAGE: storage, ...env },
    encoding: 'utf8',
  });
}

function storageFiles(): string[] {
  return readdirSync(storage).sort();
}

function dockerCalls(): string[] {
  return existsSync(log)
    ? execFileSync('cat', [log], { encoding: 'utf8' })
        .trim()
        .split('\n')
        .map((line) => line.split(' ')[0])
    : [];
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gts-backup-'));
  backups = join(root, 'backups');
  storage = join(root, 'storage');
  bin = join(root, 'bin');
  log = join(root, 'docker.log');

  for (const dir of [backups, storage, bin]) execFileSync('mkdir', ['-p', dir]);

  writeFileSync(join(bin, 'docker'), STUB_DOCKER);
  chmodSync(join(bin, 'docker'), 0o755);
  writeFileSync(join(storage, 'sqlite.db'), 'posts before the backup');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test('a backup, a change, and a restore bring back the app as it was', () => {
  const saved = run(backupCommand(APP));
  const [file] = readdirSync(backups);

  expect(saved).toContain(`Saved ${file}`);
  expect(file).toMatch(/^social-\d{4}-\d{2}-\d{2}-\d{6}\.tar\.gz$/);

  rmSync(join(storage, 'sqlite.db'));
  writeFileSync(join(storage, 'new.db'), 'made after the backup');

  expect(run(restoreCommand(APP))).toContain(`Restoring ${file}`);
  expect(storageFiles()).toEqual(['sqlite.db']);
  expect(dockerCalls().slice(-1)).toEqual(['start']);
});

test('a failed backup says so, keeps no file, and starts the app again', () => {
  const out = run(backupCommand(APP), { DOCKER_RUN_FAIL: '1' });

  expect(out).toContain('Backup failed.');
  expect(readdirSync(backups)).toEqual([]);
  expect(dockerCalls()).toEqual(['stop', 'inspect', 'run', 'start']);
});

test('with no backup in the folder, restore says so and changes nothing', () => {
  expect(run(restoreCommand(APP))).toContain('No backup of social in this folder.');
  expect(storageFiles()).toEqual(['sqlite.db']);
  expect(dockerCalls()).toEqual([]);
});

test("restore never takes another app's backup, even when its name starts the same", () => {
  writeFileSync(join(backups, 'social-media-2026-12-18-010203.tar.gz'), 'not ours');

  expect(run(restoreCommand(APP))).toContain('No backup of social in this folder.');
  expect(dockerCalls()).toEqual([]);
});

test('restore takes the newest backup by the date in its name, not by the file time', () => {
  run(backupCommand(APP));
  const [made] = readdirSync(backups);
  const older = 'social-2020-01-01-000000.tar.gz';

  execFileSync('cp', [join(backups, made), join(backups, older)]);
  // The older backup looks newest to `ls -t`.
  utimesSync(join(backups, made), new Date('2020-01-01'), new Date('2020-01-01'));

  expect(run(restoreCommand(APP))).toContain(`Restoring ${made}`);
});

test('a backup that can not be read is refused before anything is deleted', () => {
  writeFileSync(join(backups, 'social-2099-01-01-000000.tar.gz'), 'not a tar file');

  const out = run(restoreCommand(APP));

  expect(out).toContain('Restore failed.');
  expect(storageFiles()).toEqual(['sqlite.db']);
  expect(dockerCalls().slice(-1)).toEqual(['start']);
});
