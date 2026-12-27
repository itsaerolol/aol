import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { appName, isBlocked } from './classify.ts';
import { scrub } from './evidence.ts';
import type { Ledger } from './ledger.ts';
import { MIN, SEC } from './time.ts';

/** What Windows itself says is playing. It is the same line you see next to the volume keys, so music in the background counts too. */
export type Now = { app: string; title: string; artist: string; type: string };
export const EVERY = 15 * SEC;
const PLAYER = /spotify|music|tidal|soundcloud|deezer|itunes|foobar|winamp|qobuz|amazon ?music|cider/i;

export function readLine(line: string): Now[] | null {
  try {
    const v = JSON.parse(line);
    return Array.isArray(v) ? v.map((x) => ({ app: String(x.app ?? ''), title: String(x.title ?? '').trim(), artist: String(x.artist ?? '').trim(), type: String(x.type ?? '') })).filter((x) => x.title) : null;
  } catch { return null; }
}

/** "SpotifyAB.SpotifyMusic_abc!Spotify" and "Chrome.exe" both become a plain name. */
export const playerName = (id: string) => appName((id.split('!').pop() || id).replace(/\.[A-Z0-9]{20,}$/, ''));

/** Songs stay. Videos are kept apart, because a title can say more than you want to keep. */
export const isSong = (n: Now) => PLAYER.test(n.app) || /^music$/i.test(n.type);

export class NowPlaying {
  child: ChildProcess | null = null;
  timer: NodeJS.Timeout | null = null;
  config: Config;
  ledger: Ledger;
  listening: () => boolean;
  log: (line: string) => void;

  constructor(config: Config, ledger: Ledger, listening: () => boolean, log: (line: string) => void = () => {}) {
    this.config = config;
    this.ledger = ledger;
    this.listening = listening;
    this.log = log;
  }

  /** One reading. The same song seen again soon makes its line longer. */
  take(list: Now[], now: number) {
    if (!this.config.music || !this.listening()) return;
    for (const n of list) {
      const app = playerName(n.app);
      if (!isSong(n) || isBlocked(this.config, app, `${n.artist} ${n.title}`, null)) continue;
      this.ledger.play({ song: scrub(n.title).slice(0, 200), artist: scrub(n.artist).slice(0, 200), app }, now, EVERY);
    }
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
      for (const l of lines) { const list = readLine(l); if (list) this.take(list, Date.now()); }
    });
    const gone = () => {
      if (this.child !== child) return;
      this.child = null;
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
    c?.kill();
  }
}
