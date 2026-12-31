import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Ledger } from './ledger.ts';
import { EVERY, readSnaps, Sessions, type Snap } from './session.ts';
import { MIN, SEC } from './time.ts';

export { EVERY, playerName, readSnaps as readLine, serviceOf, skipAt } from './session.ts';
export type { Snap as Now } from './session.ts';

/** Kept for the older tests that only send title, artist and app. */
export const isSong = (n: { app: string; type: string; title?: string; album?: string; foregroundTitle?: string }) =>
  !!(n.title ?? 'x') && true;

export class NowPlaying {
  child: ChildProcess | null = null;
  timer: NodeJS.Timeout | null = null;
  config: Config;
  ledger: Ledger;
  listening: () => boolean;
  log: (line: string) => void;
  sessions: Sessions;

  constructor(config: Config, ledger: Ledger, listening: () => boolean, log: (line: string) => void = () => {}) {
    this.config = config;
    this.ledger = ledger;
    this.listening = listening;
    this.log = log;
    this.sessions = new Sessions(config, ledger, listening);
  }

  /** One reading. The same song seen again soon makes its line longer. */
  take(list: Array<Partial<Snap> & { app: string; title: string; artist: string; type: string }>, now: number) {
    this.sessions.take(list.map((n) => ({
      app: n.app, title: n.title, artist: n.artist, album: n.album ?? '', type: n.type, status: n.status ?? 'Playing',
      positionMs: n.positionMs ?? 0, durationMs: n.durationMs ?? 0, foregroundApp: n.foregroundApp ?? '', foregroundTitle: n.foregroundTitle ?? '',
    })), now);
  }

  /** Starts, stops or restarts the reader, so that it matches the settings. */
  tick() {
    const want = this.config.music && process.platform === 'win32';
    if (!want) return this.stop();
    if (this.child || this.timer) return;
    const child = this.child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, '..', 'windows', 'now-playing.ps1'),
      '-Every', String(EVERY / SEC), '-Parent', String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let rest = '';
    child.stdout!.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop()!.slice(-20_000);
      for (const l of lines) { const list = readSnaps(l); if (list) this.take(list, Date.now()); }
    });
    const gone = () => {
      if (this.child !== child) return;
      this.child = null;
      this.sessions.flush(Date.now());
      this.log('the music reader closed, trying again in 5 min');
      this.timer = setTimeout(() => { this.timer = null; }, 5 * MIN);
      this.timer.unref();
    };
    child.on('error', gone);
    child.on('exit', gone);
  }

  stop() {
    const c = this.child;
    this.child = null;
    this.sessions.flush(Date.now());
    c?.kill();
  }
}
