// Issue #35 probe: the local Sync runtime entry around the vendored Sync prototype
// (apps/cli/sync-prototype, SOURCE.md). `sync run` runs the prototype's capture/recover; `sync status`
// loads it read-only to count pending work and conflicts.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, type BigIntStats } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { Schema } from 'effect';

// PROVISIONAL settings format: the per-Module configuration language is a deferred decision.
// Home Manager generates this file; it is validated here, not in a second Nix schema.
const Settings = Schema.Struct({
  format: Schema.Literal('os-sync-settings/provisional-1'),
  root: Schema.String,
  state: Schema.String,
  hub: Schema.Struct({
    url: Schema.String,
    // A reference to a user-private file; the bytes are read at runtime only.
    tokenFile: Schema.String,
    // Directory of the Sync prototype's real-files/Postgres hub; without it there is no remote submission.
    prototypeHub: Schema.optional(Schema.String),
  }),
  service: Schema.Struct({ systemdUnit: Schema.String, launchdLabel: Schema.String, launchdPlist: Schema.String }),
});
type Settings = typeof Settings.Type;

// Provisional timings, not a selected policy.
const TICK_MS = 500;
const STALE_MS = 4000;
const BACKOFF_MIN_MS = 250;
const BACKOFF_MAX_MS = 4000;
const PROBE_TIMEOUT_MS = 1000;
// The Home Manager module's ExitTimeOut (10 s) plus a margin.
const LAUNCHD_STOP_WAIT_MS = 15_000;
const STATE_FORMAT = 1;
const ROOT_MARKER = '.os-sync-root.json';
// How long a run waits for another run's first binding before failing (as a restartable error).
const BIND_WAIT_MS = 10_000;

// An actionable refusal: settings, secret file, enrollment, lost or newer state, root identity, duplicate
// writer. `sync run` exits with SYNC_REFUSAL_EXIT for these, so the supervisor does not restart it.
export class SyncError extends Error {}
// EX_CONFIG from sysexits.h; systemd shows it as status=78/CONFIG.
export const SYNC_REFUSAL_EXIT = 78;

type Entry = { origin: string; outcome: { kind: string } | null; settled: boolean };
interface Prototype {
  capture(root: string, fault?: string): string;
  recover(root: string, hub: string): string;
  save(dir: string, name: string, value: unknown): void;
  baseline(root: string): { revision: number; hash: string } | null;
  outbox(root: string): { entries: Entry[] };
}
// Computed specifiers keep the prototype out of the bundle: its main guards and child spawns need the real files.
const prototypeFile = (name: string) => new URL(`../sync-prototype/${name}`, import.meta.url).href;
const loadPrototype = (): Promise<Prototype> => import(prototypeFile('lifecycle.mjs'));
const loadHash = async (): Promise<(text: string) => string> => (await import(prototypeFile('hub-commit.mjs'))).hash;

function loadSettings(file: string): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new SyncError(`cannot read settings ${file}: ${(error as Error).message}`);
  }
  let settings: Settings;
  try {
    settings = Schema.decodeUnknownSync(Settings)(raw, { onExcessProperty: 'error' });
  } catch (error) {
    throw new SyncError(`invalid settings ${file}: ${(error as Error).message}`);
  }
  const paths = [settings.root, settings.state, settings.hub.tokenFile, settings.service.launchdPlist];
  if (settings.hub.prototypeHub) paths.push(settings.hub.prototypeHub);
  for (const path of paths)
    if (!isAbsolute(path)) throw new SyncError(`invalid settings ${file}: ${path} is not absolute`);
  if (!URL.canParse(settings.hub.url)) throw new SyncError(`invalid settings ${file}: hub.url is not a URL`);
  return settings;
}

function readToken(file: string) {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new SyncError(`secret file ${file} is missing; provision it outside Nix`);
  if (stat.mode & 0o077) throw new SyncError(`secret file ${file} must be private to the user (chmod 600)`);
  return readFileSync(file, 'utf8').trim();
}

// The kernel holds this lock for the open file description and drops it on any exit, SIGKILL included.
function exclusive(file: string, timeout = 0) {
  const db = new DatabaseSync(file, { timeout });
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN IMMEDIATE');
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
const isLocked = (error: unknown) => /database is locked/.test((error as Error).message);

function acquire(state: string) {
  if (!statSync(state, { throwIfNoEntry: false })?.isDirectory()) {
    throw new SyncError(`replica state directory ${state} is missing; refusing to start or re-enroll`);
  }
  try {
    return exclusive(join(state, 'lock.sqlite'));
  } catch (error) {
    if (isLocked(error))
      throw new SyncError(`replica state ${state} is held by another sync run; leaving it untouched`);
    throw error;
  }
}

type Identity = { path: string; dev: string; ino: string };
type Binding = { stateFormat: number; stateId: string; root: Identity };
type RootMarker = { stateId: string; state: Identity };
const identityOf = (path: string, stat: BigIntStats): Identity => ({
  path,
  dev: String(stat.dev),
  ino: String(stat.ino),
});
const sameAs = (stat: BigIntStats | undefined, id: Identity) =>
  !!stat && String(stat.dev) === id.dev && String(stat.ino) === id.ino;
const readJson = <T>(file: string): T | null =>
  existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;

// shortcut: scans ancestors and the whole root at every start; a large Atlas needs an indexed registry of bound roots.
function refuseOverlap(root: string) {
  for (let dir = dirname(root); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ROOT_MARKER)))
      throw new SyncError(`root ${root} is inside bound root ${dir}; refusing overlapping roots`);
    if (dir === dirname(dir)) break;
  }
  const nested = readdirSync(root, { recursive: true, withFileTypes: true }).find(
    entry => entry.name === ROOT_MARKER && entry.parentPath !== root,
  );
  if (nested) throw new SyncError(`root ${root} contains bound root ${nested.parentPath}; refusing overlapping roots`);
}

// The state lock alone lets two runs with different state directories bind one root (or A and A/sub)
// at the same moment. One lock at a fixed path under HOME serializes every binding: overlap check plus
// marker and identity writes. It is per HOME, not per user: runs with different HOME values do not
// exclude each other.
function bindExclusively(settings: Settings, prototype: Prototype): Binding {
  const dir = join(homedir(), '.local', 'state', 'os');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let lock: DatabaseSync;
  try {
    lock = exclusive(join(dir, 'sync-bind.sqlite'), BIND_WAIT_MS);
  } catch (error) {
    if (isLocked(error)) throw new Error(`another sync run held the bind lock under HOME for ${BIND_WAIT_MS} ms`);
    throw error;
  }
  try {
    return bind(settings, prototype);
  } finally {
    lock.close();
  }
}

// Ties the canonical root and the replica state together. Never enrolls: enrollment is a separate, still-open step.
function bind(settings: Settings, prototype: Prototype): Binding {
  const rootStat = statSync(settings.root, { bigint: true, throwIfNoEntry: false });
  if (!rootStat?.isDirectory()) throw new SyncError(`root ${settings.root} is missing; refusing to start or re-enroll`);
  const root = realpathSync.native(settings.root);
  const stateStat = statSync(settings.state, { bigint: true });
  const bound = readJson<Binding>(join(settings.state, 'identity.json'));
  if (bound && bound.stateFormat > STATE_FORMAT) {
    throw new SyncError(
      `replica state ${settings.state} has format ${bound.stateFormat}, newer than this build supports (${STATE_FORMAT}); ` +
        'install the matching release; nothing was changed',
    );
  }
  if (bound && bound.stateFormat !== STATE_FORMAT)
    throw new SyncError(`unknown replica state format ${bound.stateFormat}`);
  refuseOverlap(root);
  const markerFile = join(root, ROOT_MARKER);
  const marker = readJson<RootMarker>(markerFile);
  if (bound) {
    // An alias (symlink, letter case) passes; a moved or replaced root does not.
    const recorded = statSync(bound.root.path, { bigint: true, throwIfNoEntry: false });
    if (!sameAs(recorded, bound.root) || !sameAs(rootStat, bound.root)) {
      throw new SyncError(
        `replica state ${settings.state} belongs to root ${bound.root.path} (${bound.root.dev}:${bound.root.ino}); ` +
          `${root} is a different, moved or replaced directory. Changing the root is not a migration; refusing`,
      );
    }
    if (marker && marker.stateId !== bound.stateId)
      throw new SyncError(`root ${root} is bound to other replica state ${marker.state.path}`);
    // Finishes a first binding interrupted between its two writes.
    if (!marker)
      prototype.save(root, ROOT_MARKER, {
        stateId: bound.stateId,
        state: identityOf(realpathSync.native(settings.state), stateStat),
      });
    return bound;
  }
  if (marker) {
    throw new SyncError(
      sameAs(stateStat, marker.state)
        ? `root ${root} is bound to replica state ${marker.state.path}, whose identity.json is missing; refusing to re-enroll or create fresh state`
        : `root ${root} is bound to other replica state ${marker.state.path}; refusing`,
    );
  }
  if (!existsSync(join(root, 'outbox.json')))
    throw new SyncError(`root ${root} is not enrolled; sync run never enrolls`);
  prototype.outbox(root); // the prototype's own check that its records belong to this directory
  if (readdirSync(settings.state).some(name => !name.startsWith('lock.sqlite'))) {
    throw new SyncError(`replica state ${settings.state} has files but no identity.json; refusing`);
  }
  const binding = { stateFormat: STATE_FORMAT, stateId: randomUUID(), root: identityOf(root, rootStat) };
  prototype.save(settings.state, 'identity.json', binding);
  prototype.save(root, ROOT_MARKER, {
    stateId: binding.stateId,
    state: identityOf(realpathSync.native(settings.state), stateStat),
  });
  return binding;
}

type Snapshot = {
  lifecycle: 'running' | 'stopped';
  pid: number;
  observedAt: string;
  connection: { state: 'unknown' | 'connected' | 'unreachable' | 'hub-error'; error?: string; retryInMs?: number };
  release: { cli: string; api: string | null; compatible: boolean | null; reason?: string };
  capture: string | null;
  recover: string | null;
};

async function probeHub(url: string, token: string, signal: AbortSignal) {
  const response = await fetch(new URL('/__probe/release', url), {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return ((await response.json()) as { release: string | null }).release;
}

export async function runSync(configFile: string, release: string, signal: AbortSignal, log: (line: string) => void) {
  const settings = loadSettings(configFile);
  const token = readToken(settings.hub.tokenFile);
  const prototype = await loadPrototype();
  const lock = acquire(settings.state);
  try {
    const root = bindExclusively(settings, prototype).root.path;
    // Probe-only hook: arms the prototype's own SIGKILL checkpoints (e.g. capture-written).
    const fault = process.env.OS_SYNC_PROBE_FAULT;
    const snapshot: Snapshot = {
      lifecycle: 'running',
      pid: process.pid,
      observedAt: '',
      connection: { state: 'unknown' },
      release: { cli: release, api: null, compatible: null },
      capture: null,
      recover: null,
    };
    const publish = () =>
      prototype.save(settings.state, 'status.json', { ...snapshot, observedAt: new Date().toISOString() });
    let delay = BACKOFF_MIN_MS;
    let nextProbe = 0;
    // One line per change of the hub probe or submission outcome, not per retry.
    const reported = { probe: '', submit: '' };
    const report = (kind: keyof typeof reported, line: string) =>
      line !== reported[kind] && log((reported[kind] = line));
    log(`sync: running root=${root} state=${settings.state}`);
    while (!signal.aborted) {
      // Local bookkeeping first; it never waits for the network.
      snapshot.capture = prototype.capture(root, fault);
      if (Date.now() >= nextProbe) {
        try {
          const api = await probeHub(settings.hub.url, token, signal);
          snapshot.connection = { state: 'connected' };
          snapshot.release = { cli: release, api, compatible: api === release };
          if (api !== release)
            snapshot.release.reason = `API release ${api} differs from CLI release ${release}; remote synchronization paused`;
          delay = BACKOFF_MIN_MS;
          nextProbe = 0;
          report('probe', api === release ? `sync: hub connected, release ${api}` : `sync: ${snapshot.release.reason}`);
        } catch (error) {
          if (signal.aborted) break;
          const cause = (error as { cause?: { code?: string } }).cause?.code ?? (error as Error).message;
          snapshot.connection = { state: 'unreachable', error: cause, retryInMs: delay };
          nextProbe = Date.now() + delay;
          report('probe', `sync: hub unreachable (${cause}), retrying with backoff up to ${BACKOFF_MAX_MS} ms`);
          delay = Math.min(delay * 2, BACKOFF_MAX_MS);
        }
      }
      const pending = prototype.outbox(root).entries.some(entry => !entry.settled);
      if (
        pending &&
        snapshot.release.compatible &&
        snapshot.connection.state !== 'unreachable' &&
        settings.hub.prototypeHub
      ) {
        try {
          snapshot.recover = prototype.recover(root, settings.hub.prototypeHub);
          snapshot.connection = { state: 'connected' };
          report('submit', `sync: hub submission ${snapshot.recover}`);
        } catch (error) {
          // The prototype records nothing locally before the hub answers.
          const lines = (error as Error).message.split('\n');
          snapshot.connection = { state: 'hub-error', error: lines.find(line => /Error/.test(line)) ?? lines[0] };
          report('submit', `sync: hub submission failed: ${snapshot.connection.error}`);
        }
      }
      publish();
      await sleep(TICK_MS, undefined, { signal }).catch(() => {});
    }
    // Every prototype call is synchronous, so no local write is in flight here.
    snapshot.lifecycle = 'stopped';
    publish();
    log('sync: stopped; local work preserved');
  } finally {
    lock.close();
  }
  throw signal.reason;
}

function observation(snapshot: Snapshot | null) {
  if (!snapshot) return { observation: 'unavailable' as const };
  const ageMs = Date.now() - Date.parse(snapshot.observedAt);
  if (snapshot.lifecycle === 'stopped') return { observation: 'recorded' as const, ageMs };
  return { observation: ageMs > STALE_MS ? ('stale' as const) : ('fresh' as const), ageMs };
}

export async function syncStatus(configFile: string, release: string) {
  const settings = loadSettings(configFile);
  const snapshot = readJson<Snapshot>(join(settings.state, 'status.json'));
  const seen = observation(snapshot);
  const current = seen.observation === 'fresh';
  const root = readJson<Binding>(join(settings.state, 'identity.json'))?.root.path ?? settings.root;
  let pending: object;
  let conflicts: object;
  try {
    const prototype = await loadPrototype();
    const hash = await loadHash();
    const entries = prototype.outbox(root).entries;
    const base = prototype.baseline(root);
    pending = {
      observation: 'local-files',
      outbox: entries.filter(entry => !entry.settled).length,
      workingFileDiffersFromBaseline: base
        ? hash(readFileSync(join(root, 'note.md'), 'utf8')) !== base.hash
        : 'baseline-review',
    };
    conflicts = {
      observation: 'local-files',
      count: entries.filter(entry => entry.outcome?.kind === 'conflict').length,
    };
  } catch (error) {
    pending = conflicts = { observation: 'unavailable', error: (error as Error).message.split('\n')[0] };
  }
  return {
    lifecycle: {
      state: !snapshot ? 'unknown' : current || snapshot.lifecycle === 'stopped' ? snapshot.lifecycle : 'unknown',
      ...seen,
      lastReported: snapshot?.lifecycle ?? null,
      pid: snapshot?.pid ?? null,
    },
    service: serviceState(settings),
    connection: {
      ...(current ? snapshot!.connection : { state: 'unknown' }),
      ...seen,
      last: snapshot?.connection ?? null,
    },
    release: { cli: release, ...seen, last: snapshot?.release ?? null },
    pending,
    conflicts,
    // The probe never observes the hub head, so it cannot claim the replica is caught up.
    remoteHead: {
      observation: 'unavailable',
      reason: 'not observed by this probe; a PID or empty outbox is not caught up',
    },
  };
}

const command = (file: string, ...args: string[]) => {
  const result = spawnSync(file, args, { encoding: 'utf8' });
  // A missing executable (ENOENT) sets `error` and leaves stdout and stderr null.
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr || result.error?.message || '' };
};
const systemctl = (...args: string[]) => command('systemctl', '--user', ...args);
const launchctl = (...args: string[]) => command('/bin/launchctl', ...args);
const firstLine = (text: string) => text.trim().split('\n')[0];

function serviceState(settings: Settings) {
  if (process.platform === 'linux') {
    const unit = settings.service.systemdUnit;
    const show = systemctl('show', '--property=LoadState,ActiveState', unit);
    if (show.status !== 0) return { manager: 'systemd', unit, state: 'unavailable', error: firstLine(show.stderr) };
    const field = (name: string) => show.stdout.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1];
    return { manager: 'systemd', unit, state: field('LoadState') === 'not-found' ? 'absent' : field('ActiveState') };
  }
  if (process.platform === 'darwin') {
    const label = settings.service.launchdLabel;
    const domain = `gui/${process.getuid!()}`;
    // Without the installed plist there is nothing to load; launchd is not queried.
    if (!existsSync(settings.service.launchdPlist)) return { manager: 'launchd', label, state: 'absent' };
    if (launchctl('print', domain).status !== 0)
      return { manager: 'launchd', label, state: 'unavailable', error: `no ${domain} session` };
    if (launchctl('print', `${domain}/${label}`).status === 0) return { manager: 'launchd', label, state: 'loaded' };
    return { manager: 'launchd', label, state: 'not-loaded' };
  }
  return { state: 'unavailable', error: `unsupported platform ${process.platform}` };
}

// Thin wrappers over the native user manager; never launches a fallback process or touches a foreground run.
export async function syncService(configFile: string, action: 'up' | 'down') {
  const settings = loadSettings(configFile);
  const fallback = 'Not starting a fallback process.';
  if (process.platform === 'linux') {
    const unit = settings.service.systemdUnit;
    const show = systemctl('show', '--property=LoadState', '--value', unit);
    if (show.status !== 0) {
      throw new SyncError(
        `no systemd user manager session (${firstLine(show.stderr)}); log in to a user session. ${fallback}`,
      );
    }
    if (show.stdout.trim() === 'not-found') {
      throw new SyncError(`${unit} is not installed; enable Sync in Home Manager and activate. ${fallback}`);
    }
    // Manual starts count toward StartLimitBurst; clearing the counter keeps repeated `up` idempotent.
    if (action === 'up') {
      const reset = systemctl('reset-failed', unit);
      if (reset.status !== 0)
        throw new SyncError(`systemctl --user reset-failed ${unit} failed: ${firstLine(reset.stderr)}`);
    }
    const verb = action === 'up' ? 'start' : 'stop';
    const result = systemctl(verb, unit);
    if (result.status !== 0)
      throw new SyncError(`systemctl --user ${verb} ${unit} failed: ${firstLine(result.stderr)}`);
    return `${unit}: ${action === 'up' ? 'started' : 'stopped'}`;
  }
  if (process.platform === 'darwin') {
    const { launchdLabel: label, launchdPlist: plist } = settings.service;
    const domain = `gui/${process.getuid!()}`;
    if (!existsSync(plist))
      throw new SyncError(`${plist} is not installed; enable Sync in Home Manager and activate. ${fallback}`);
    if (launchctl('print', domain).status !== 0)
      throw new SyncError(`no ${domain} login session; log in graphically. ${fallback}`);
    const service = `${domain}/${label}`;
    const run = (...args: string[]) => {
      const result = launchctl(...args);
      if (result.status !== 0) throw new SyncError(`launchctl ${args.join(' ')} failed: ${firstLine(result.stderr)}`);
    };
    // A booted-out service stays listed as `state = SIGTERMed` until its process exits; launchd kills
    // it at ExitTimeOut. Bootstrapping meanwhile fails or is lost when the old instance goes away.
    const print = launchctl('print', service);
    const stopping = print.status === 0 && /^\tstate = SIG[A-Z]+ed$/m.test(print.stdout);
    if (action === 'up') {
      if (stopping)
        throw new SyncError(`${service} is still stopping; run \`os sync up\` again once it has exited. ${fallback}`);
      if (print.status !== 0) run('bootstrap', domain, plist);
      return `${label}: loaded`;
    }
    if (print.status === 0) {
      if (!stopping) run('bootout', service);
      // bootout returns before the process exits on macOS 14; `down` returns only once it is gone.
      const deadline = Date.now() + LAUNCHD_STOP_WAIT_MS;
      while (launchctl('print', service).status === 0) {
        if (Date.now() > deadline)
          throw new SyncError(
            `${service} is still stopping after ${LAUNCHD_STOP_WAIT_MS / 1000} s; see \`launchctl print ${service}\``,
          );
        await sleep(100);
      }
    }
    return `${label}: unloaded`;
  }
  throw new SyncError(`unsupported platform ${process.platform}`);
}
