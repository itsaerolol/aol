import { execFile } from 'node:child_process';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { type Config, saveConfig } from './config.ts';
import { MIN } from './time.ts';

/** Opens the page to your own devices through Tailscale. Vitoz itself still listens on this PC only. */
export type PhoneState = { on: boolean; state: 'off' | 'starting' | 'ready' | 'problem'; text: string | null; url: string | null };
export type Tail = (args: string[]) => Promise<{ ok: boolean; out: string }>;

const EXE = 'C:\\Program Files\\Tailscale\\tailscale.exe';
export const tail: Tail = (args) => new Promise((done) => {
  const exe = process.env.VITOZ_TAILSCALE || (existsSync(EXE) ? EXE : 'tailscale');
  const [file, more] = /\.[cm]?[jt]s$/.test(exe) ? [process.execPath, [exe]] : [exe, []];
  execFile(file, [...more, ...args], { windowsHide: true, timeout: 20_000, encoding: 'utf8', maxBuffer: 20_000_000 }, (e: any, out, err) =>
    done({ ok: !e, out: e?.code === 'ENOENT' ? 'missing' : e ? `${err || out || e.message}` : out }));
});

export const CODE_LIFE = 5 * MIN;
const TRIES = 5;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Phone {
  private config: Config;
  private run: Tail;
  private now: () => number;
  private save: () => void;
  private log: (line: string) => void;
  /** Names this PC has on your own network. Empty means nobody but this PC gets in. */
  hosts: string[] = [];
  private state: PhoneState['state'] = 'off';
  private text: string | null = null;
  private code: { code: string; until: number; left: number } | null = null;
  private busy: Promise<void> = Promise.resolve();

  constructor(config: Config, log: (line: string) => void = () => {}, run: Tail = tail, now: () => number = Date.now, save: () => void = () => saveConfig(config)) {
    this.config = config;
    this.log = log;
    this.run = run;
    this.now = now;
    this.save = save;
  }

  view(): PhoneState {
    return { on: this.config.phone, state: this.config.phone && this.state === 'off' ? 'starting' : this.state, text: this.text, url: this.state === 'ready' ? `http://${this.hosts[0]}` : null };
  }

  /** Makes Tailscale match the setting. One at a time. */
  sync(): Promise<void> { return this.busy = this.busy.then(() => this.match()).catch((e) => this.stop('Tailscale could not be read.', (e as Error).message)); }

  private stop(text: string | null, why = text) {
    this.hosts = [];
    const state = text ? 'problem' : 'off';
    if (state !== this.state || text !== this.text) this.log(text ? `phone: ${why}` : 'phone: off');
    this.state = state;
    this.text = text;
  }

  private async match() {
    const { port, phone, phoneOpen } = this.config;
    if (!phone && !phoneOpen) { this.hosts = []; this.state = 'off'; this.text = null; return; }
    const got = await this.run(['status', '--json']);
    if (!got.ok) return this.stop(phone ? got.out === 'missing' ? 'Tailscale is not on this PC. Install it and sign in first.' : 'Tailscale does not answer. Open it on this PC.' : null);
    const s = JSON.parse(got.out);
    const name = String(s.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
    if (s.BackendState !== 'Running' || !name) return this.stop(phone ? 'Tailscale is not connected. Open it on this PC.' : null);
    const full = `${name}:${port}`;
    const serving = async () => { const r = await this.run(['serve', 'status', '--json']); return r.ok ? JSON.parse(r.out || '{}') ?? {} : {}; };
    const mine = `http://127.0.0.1:${port}`;
    const now = await serving();
    const there = Object.values((now.Web?.[full]?.Handlers ?? {}) as Record<string, { Proxy?: string }>).map((h) => h.Proxy ?? '');
    if (!phone) {
      if (there.length && there.every((p) => p === mine)) await this.run(['serve', `--http=${port}`, 'off']);
      this.config.phoneOpen = false;
      this.save();
      return this.stop(null);
    }
    // A funnel would open it to the whole internet. That never happens here, whoever set it.
    if (now.AllowFunnel?.[full]) return this.stop(`Tailscale Funnel is on for port ${port}, which opens it to the internet. Turn that off first.`);
    if (there.some((p) => p !== mine)) return this.stop(`Tailscale already uses port ${port} for something else.`);
    if (!there.length) {
      const r = await this.run(['serve', '--bg', `--http=${port}`, mine]);
      if (!r.ok) return this.stop('Tailscale did not allow it.', `tailscale serve said ${r.out.trim().split('\n')[0]?.slice(0, 200)}`);
      const after = await serving();
      if (after.AllowFunnel?.[full] || !after.Web?.[full]) return this.stop('Tailscale did not open the page.');
    }
    if (!this.config.phoneOpen) { this.config.phoneOpen = true; this.save(); }
    const short = name.split('.')[0];
    this.hosts = s.CurrentTailnet?.MagicDNSEnabled === false ? [full] : [`${short}:${port}`, full];
    if (this.state !== 'ready') this.log('phone: ready');
    this.state = 'ready';
    this.text = null;
  }

  /** A short code you read on this PC and type on the phone. It works once. */
  newCode(): { code: string; until: number } | null {
    if (this.state !== 'ready') return null;
    this.code = { code: String(randomInt(1e6)).padStart(6, '0'), until: this.now() + CODE_LIFE, left: TRIES };
    return { code: this.code.code, until: this.code.until };
  }

  /** Gives the phone its own key for the right code. A few wrong ones end the code. */
  enter(given: unknown): { key: string } | { error: string } {
    const c = this.code;
    if (!c || c.until <= this.now()) { this.code = null; return { error: 'Get a code on your PC first. It is in Settings, under On your phone.' }; }
    if (!same(String(given ?? '').replace(/\D/g, ''), c.code)) {
      if (--c.left <= 0) { this.code = null; return { error: 'Too many wrong codes. Get a new one on your PC.' }; }
      return { error: 'That code is not right.' };
    }
    this.code = null;
    this.log('phone: a device signed in');
    return { key: this.config.phoneKey };
  }

  allowed(cookie: string): boolean { return !!this.config.phoneKey && same(cookie, this.config.phoneKey); }

  /** Signs out every phone at once. */
  forget() { this.config.phoneKey = randomBytes(24).toString('base64url'); this.code = null; this.save(); this.log('phone: signed out everywhere'); }
}
