import { type ChildProcess, execFile, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, join } from 'node:path';
import { uptime } from 'node:os';
import { type Config, homeDir, writeJson } from './config.ts';
import type { Ledger, State } from './ledger.ts';
import { inQuietHours, MIN, SEC } from './time.ts';

export const CLOSED_BY = 'Something closed Vitoz while you were signed in';
export const NOT_STARTED = 'The PC was on, but Vitoz had not started';
export const RECORDER_VERSION = '0.4.15';

export type Health = {
  frame_status: string; audio_status: string; last_frame_timestamp: string | null; version?: string;
};
export type Pause = { since: number; until: number | null } | null;

/** The parts that touch the real machine, so tests can swap them. */
export type Machine = {
  now(): number;
  bootedAt(): number;
  /** When you signed in to Windows, or null when that can't be told. */
  signedInAt?(): number | null;
  /** Tells if this process number is truly our recorder. Windows hands old numbers to new programs. */
  leftover?(pid: number, config: Config): Promise<boolean>;
  start(config: Config, port: number): ChildProcess;
  stop(child: { pid?: number; kill?: (s?: any) => any }): void;
  health(port: number): Promise<Health | null>;
  retention(config: Config, port: number): Promise<boolean>;
  locked(): Promise<boolean>;
  freePort(): Promise<number>;
};

export function recorderArgs(config: Config, port: number): string[] {
  return [
    ...config.recorderArgs, 'record', '--data-dir', config.rawDir, '--port', String(port),
    '--disable-telemetry', '--disable-clipboard-capture', '--disable-keyboard-capture', '--disable-snapshot-compaction',
    '--retention-days', String(config.rawDays), '--retention-mode', 'all',
    '--auto-destruct-pid', String(process.pid),
    ...(config.audio ? (config.audioEngine ? ['--audio-transcription-engine', config.audioEngine] : []) : ['--disable-audio']),
    ...config.blockedWindows.flatMap((w) => ['--ignored-windows', w]),
    ...config.blockedSites.flatMap((s) => ['--ignored-urls', s]),
  ];
}

const LOG_LIMIT = 2 * 1024 * 1024;

export function machine(): Machine {
  return {
    now: Date.now,
    bootedAt: () => Date.now() - uptime() * 1000,
    /** Fast Startup keeps the PC's own clock running through a shutdown. The first programs of your session tell the truth. */
    signedInAt() {
      if (process.platform !== 'win32') return null;
      try {
        const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          "$s=(Get-Process -Id $PID).SessionId; Get-Process sihost,explorer,taskhostw,ctfmon -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $s -and $_.StartTime } | Sort-Object StartTime | Select-Object -First 1 | ForEach-Object { ([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds() }"],
          { windowsHide: true, timeout: 15_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        return /^\d{13}$/.test(out) ? Number(out) : null;
      } catch { return null; }
    },
    async leftover(pid, config) {
      if (process.platform !== 'win32') return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(config.rawDir);
      const exe = basename(config.recorder || 'screenpipe.exe').toLowerCase();
      return new Promise((r) => { execFile('tasklist', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 10_000 }, (e, out) => r(!e && out.toLowerCase().includes(`"${exe}"`))); });
    },
    start(config, port) {
      mkdirSync(config.rawDir, { recursive: true });
      const child = spawn(config.recorder, recorderArgs(config, port), {
        cwd: dirname(config.recorder),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          SCREENPIPE_API_KEY: config.recorderKey,
          // The recorder tries to fetch its own AI agent in the background. Point that at nothing.
          BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/',
          NPM_CONFIG_REGISTRY: 'http://127.0.0.1:9/',
        },
      });
      const log = join(config.rawDir, 'recorder.log');
      let size = 0;
      const write = (chunk: Buffer) => {
        try {
          if (size === 0 || size > LOG_LIMIT) { rmSync(log, { force: true }); size = 0; }
          appendFileSync(log, chunk);
          size += chunk.length;
        } catch { /* a full log must not stop recording */ }
      };
      child.stdout?.on('data', write);
      child.stderr?.on('data', write);
      return child;
    },
    stop(child) {
      if (!child.pid) return;
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else try { process.kill(child.pid, 'SIGKILL'); } catch { /* already gone */ }
    },
    async health(port) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(8000) });
        return (await r.json()) as Health;
      } catch {
        return null;
      }
    },
    /** The recorder's own cleanup request is refused by its own login check, so it never runs. We ask, then confirm. */
    async retention(config, port) {
      const auth = { authorization: `Bearer ${config.recorderKey}`, 'content-type': 'application/json' };
      const base = `http://127.0.0.1:${port}/retention`;
      try {
        await fetch(`${base}/configure`, {
          method: 'POST', headers: auth, signal: AbortSignal.timeout(8000),
          body: JSON.stringify({ enabled: true, retention_days: config.rawDays, mode: 'all' }),
        });
        const s: any = await (await fetch(`${base}/status`, { headers: auth, signal: AbortSignal.timeout(8000) })).json();
        return s.enabled === true && s.retention_days === config.rawDays && s.mode === 'all';
      } catch {
        return false;
      }
    },
    locked: () => new Promise((resolve) => {
      if (process.platform !== 'win32') return resolve(false);
      execFile('tasklist', ['/FI', 'IMAGENAME eq LogonUI.exe', '/NH'], { windowsHide: true, timeout: 5000 },
        (e, out) => resolve(!e && /LogonUI\.exe/i.test(out)));
    }),
    freePort: () => new Promise((resolve, reject) => {
      const s = createServer();
      s.on('error', reject);
      s.listen(0, '127.0.0.1', () => { const { port } = s.address() as any; s.close(() => resolve(port)); });
    }),
  };
}

const BACKOFF = [5 * SEC, 15 * SEC, 60 * SEC];
const FAIL_WINDOW = 10 * MIN;
const SLOW_RETRY = 10 * MIN;
const BOOT_LIMIT = 15 * MIN; // the first start downloads speech models
const FROZEN_AFTER = 2 * MIN;
const SLEEP_JUMP = 90 * SEC;

/** One loop that decides whether to record, keeps the recorder alive, and writes down why whenever it is not. */
export class Supervisor {
  child: ChildProcess | null = null;
  port = 0;
  state: State = 'starting';
  detail: string | null = null;
  pause: Pause = null;
  retentionOk: boolean | null = null;
  audioStatus = '';
  lastFrame = 0;
  private started = 0;
  private healthyAt = 0;
  private everHealthy = false;
  private lastTick = 0;
  private nextStart = 0;
  private failures: number[] = [];
  private attention: string | null = null;
  private retentionTry = 0;
  private audioBadSince = 0;
  private busy: Promise<void> | null = null;
  /** Set while a recorder from the last run is looked for. */
  private stray: Promise<void> | null = null;
  /** Told to stop but not seen to close yet. */
  private dying = new Map<ChildProcess, number>();
  private config: Config;
  private ledger: Ledger;
  private m: Machine;
  private file: string;
  private log: (s: string) => void;

  constructor(config: Config, ledger: Ledger, m: Machine = machine(), file = join(homeDir(), 'state.json'), log: (s: string) => void = () => {}) {
    this.config = config;
    this.ledger = ledger;
    this.m = m;
    this.file = file;
    this.log = log;
    this.restore();
  }

  private restore() {
    let saved: any = null;
    if (existsSync(this.file)) {
      try {
        saved = JSON.parse(readFileSync(this.file, 'utf8'));
      } catch {
        // If the pause cannot be read, stay paused. Recording by mistake is the worse error.
        this.pause = { since: this.m.now(), until: null };
      }
    }
    if (saved?.pause) this.pause = saved.pause;
    if (saved?.pid) this.stray = this.killStray(Number(saved.pid));
    const now = this.m.now();
    const last = this.ledger.lastSpan();
    const signedIn = this.m.signedInAt?.() ?? null;
    const before = JSON.parse(this.ledger.get('start') ?? 'null');
    if (before?.signedIn) this.ledger.splitOff(before.at - before.away, before.signedIn, before.at, NOT_STARTED);
    this.ledger.set('start', JSON.stringify({ at: now, signedIn, away: last ? Math.max(0, now - last.end) : 0 }));
    if (last) {
      const up = Math.max(this.m.bootedAt(), signedIn ?? 0);
      // You were signed in all along, so something ended Vitoz itself.
      if (up <= last.end) this.ledger.fill('closed', now, signedIn ? CLOSED_BY : null);
      else {
        this.ledger.fill('off', now, null);
        if (signedIn) this.ledger.splitOff(last.end, signedIn, now, NOT_STARTED);
      }
    }
  }

  /** Ends a recorder that the last run left behind. A new one waits for this, since Windows can hand it the same number. */
  private async killStray(pid: number) {
    try { if (await this.m.leftover?.(pid, this.config)) this.m.stop({ pid }); } catch { /* gone */ } finally { this.stray = null; }
  }

  private save() { writeJson(this.file, { pause: this.pause, pid: this.child?.pid ?? null }); }

  private set(state: State, detail: string | null = null) {
    if (state !== this.state) this.log(`${this.state} to ${state}${detail ? `: ${detail}` : ''}`);
    this.state = state;
    this.detail = detail;
    this.ledger.mark(state, this.m.now(), detail);
  }

  async setPause(minutes: number | null) {
    const now = this.m.now();
    this.pause = { since: now, until: minutes === null ? null : now + minutes * MIN };
    this.save();
    this.end();
    this.set('paused');
  }

  async resume() {
    this.pause = null;
    this.failures = [];
    this.attention = null;
    this.nextStart = 0;
    this.save();
    await this.tick();
  }

  /** New settings reach the recorder only through a fresh start. */
  restart() {
    if (!this.child) return;
    this.end();
    this.set('restarting', 'New settings');
    this.nextStart = 0;
  }

  private end() {
    const child = this.child;
    this.child = null;
    this.retentionOk = null;
    this.audioStatus = '';
    this.audioBadSince = 0;
    if (child) {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        this.dying.set(child, this.m.now());
        child.once('exit', () => this.dying.delete(child));
      }
      this.m.stop(child);
    }
    this.save();
  }

  shutdown() {
    this.end();
    this.ledger.mark(this.state, this.m.now(), this.detail);
  }

  tick(): Promise<void> {
    this.busy ??= this.step().finally(() => { this.busy = null; });
    return this.busy;
  }

  private async step() {
    const now = this.m.now();
    if (this.lastTick && now - this.lastTick > SLEEP_JUMP) {
      this.ledger.fill('asleep', now, null);
      this.healthyAt = now; // it was asleep too, so give it time to wake
    }
    this.lastTick = now;
    for (const [child, since] of this.dying) if (now - since > 5 * SEC) this.m.stop(child);

    if (this.pause?.until && now >= this.pause.until) { this.pause = null; this.save(); }
    const rest: State | null = this.pause ? 'paused' : inQuietHours(this.config.quiet, now) ? 'quiet' : null;
    if (rest) {
      if (this.child) this.end();
      this.failures = [];
      this.attention = null;
      this.nextStart = 0;
      return this.set(rest);
    }
    if (!this.child) return this.begin(now);

    const child = this.child;
    const h = await this.m.health(this.port);
    if (this.child !== child) return; // paused or stopped while we waited
    const t = this.m.now();
    if (h?.last_frame_timestamp) this.lastFrame = Date.parse(h.last_frame_timestamp);
    const ok = h?.frame_status === 'ok' || (h?.frame_status === 'not_started' && t - this.started < BOOT_LIMIT);
    if (h?.frame_status === 'ok') { this.healthyAt = t; this.everHealthy = true; }

    if (!this.everHealthy) {
      if (t - this.started > BOOT_LIMIT) return this.fail('It did not start in 15 minutes');
      return this.set(this.failures.length ? 'restarting' : 'starting', this.attention);
    }
    if (!ok && t - this.healthyAt > FROZEN_AFTER) return this.fail(h ? 'It stopped seeing the screen' : 'It stopped answering');
    if (t - this.started > FAIL_WINDOW) { this.failures = []; this.attention = null; }

    if (this.retentionOk !== true && t >= this.retentionTry) {
      this.retentionOk = await this.m.retention(this.config, this.port);
      this.retentionTry = t + MIN;
      if (this.child !== child) return;
    }
    this.audioStatus = h?.audio_status ?? this.audioStatus;
    this.audioBadSince = ['stale', 'not_started'].includes(this.audioStatus) ? this.audioBadSince || t : 0;

    const quietFor = t - Math.max(this.lastFrame, this.started);
    const locked = quietFor > 45 * SEC && await this.m.locked();
    if (this.child !== child) return;
    this.set(locked ? 'locked' : 'recording');
  }

  private async begin(now: number) {
    if (!this.config.recorder || !existsSync(this.config.recorder)) {
      return this.set('attention', 'The recorder is not installed. Run setup again.');
    }
    if (now < this.nextStart) return this.set(this.attention ? 'attention' : 'restarting', this.attention ?? this.detail);
    await this.stray;
    const port = await this.m.freePort();
    if (this.pause || this.child || this.dying.size) return;
    let child: ChildProcess;
    try {
      child = this.m.start(this.config, port);
    } catch (e) {
      return this.fail((e as Error).message);
    }
    this.child = child;
    this.port = port;
    this.started = this.healthyAt = this.m.now();
    this.everHealthy = false;
    this.retentionTry = 0;
    const gone = (why: string) => { if (this.child === child) this.fail(why); };
    child.on('error', (e) => gone(e.message));
    child.on('exit', (code) => gone(`It closed by itself (code ${code ?? 'none'})`));
    this.save();
    this.set(this.failures.length ? 'restarting' : 'starting', this.attention);
  }

  private fail(why: string) {
    const now = this.m.now();
    this.end();
    this.failures = [...this.failures.filter((t) => now - t < FAIL_WINDOW + SLOW_RETRY), now];
    const n = this.failures.length;
    this.log(`recorder failed (${n}): ${why}`);
    if (n > BACKOFF.length) {
      this.attention = `${why}. Trying again every 10 minutes.`;
      this.nextStart = now + SLOW_RETRY;
      this.set('attention', this.attention);
    } else {
      this.nextStart = now + BACKOFF[n - 1];
      this.set('restarting', why);
    }
  }

  warnings(): string[] {
    const out: string[] = [];
    const now = this.m.now();
    if ([...this.dying.values()].some((t) => now - t > 15 * SEC)) out.push('The recorder would not stop. Restart your PC to be sure.');
    if (this.child && this.retentionOk === false) out.push('Old raw data is not being deleted yet.');
    if (this.config.audio && this.audioBadSince && now - this.audioBadSince > 10 * MIN) out.push('Sound is not being recorded. Check your mic.');
    return out;
  }
}

/**
 * The block list hides a window only while it is in front. A picture can still catch a bank page on the other monitor,
 * so pictures go after a minute. Nothing in the day view needs them.
 */
export function sweepScreenshots(rawDir: string, now: number, olderThan = MIN): number {
  let gone = 0;
  // The recorder nests its folder: raw/data/data/2026-12-25. Other builds may not.
  for (const root of [join(rawDir, 'data', 'data'), join(rawDir, 'data')]) {
    if (!existsSync(root)) continue;
    for (const day of readdirSync(root)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
      for (const f of readdirSync(join(root, day))) {
        if (!/^\d{12,14}_m\d+\.jpg$/.test(f)) continue;
        const path = join(root, day, f);
        try {
          if (now - statSync(path).mtimeMs > olderThan) { rmSync(path); gone++; }
        } catch { /* still being written, next time */ }
      }
    }
  }
  return gone;
}

/** Asks the recorder's own list where a recent picture went, so a changed folder layout cannot fail in silence. */
export function screenshotsLeft(rawDir: string, now: number): boolean {
  const file = join(rawDir, 'db.sqlite');
  if (!existsSync(file)) return false;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const at = (t: number) => new Date(t).toISOString().replace('Z', '');
    const rows = db.prepare('SELECT snapshot_path AS p FROM frames WHERE timestamp > ? AND timestamp < ? AND snapshot_path IS NOT NULL ORDER BY timestamp DESC LIMIT 20')
      .all(at(now - 60 * MIN), at(now - 3 * MIN)) as { p: string }[];
    return rows.some((r) => /\.jpe?g$/i.test(r.p) && existsSync(r.p));
  } finally {
    db.close();
  }
}
