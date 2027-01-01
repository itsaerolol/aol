import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isRemote, mayUse } from './openrouter.ts';

export type QuietHours = { on: boolean; from: string; to: string };
export type ProjectRule = { name: string; words: string[] };
export type NoteSettings = { on: boolean; at: string; model: string };

export type Config = {
  key: string;
  recorderKey: string;
  port: number;
  recorder: string;
  recorderArgs: string[];
  rawDir: string;
  rawDays: number;
  keepScreenshots: boolean;
  audio: boolean;
  /** Writes down which song plays and when, as Windows reports it. */
  music: boolean;
  /** Client ID of the owner's Spotify developer app. The secret is never stored. */
  spotifyClientId: string;
  audioEngine: string;
  quiet: QuietHours;
  blockedSites: string[];
  blockedWindows: string[];
  projectRoots: string[];
  projects: ProjectRule[];
  /** Words in an app name or window title that mark it as a place where your AI agents write. Common ones are known already. */
  agentApps: string[];
  notes: NoteSettings;
  /** Lets Claude and other tools on this PC search the notes. What they read can leave the PC with them. */
  tools: boolean;
  /** Opens the page to your own devices on Tailscale, with a key of their own. */
  phone: boolean;
  phoneKey: string;
  /** Vitoz opened the port in Tailscale, so Vitoz closes it again. */
  phoneOpen: boolean;
};

/** Fits an 8 GB card. The small one is for PCs with less. */
export const DEFAULT_MODEL = 'gemma4:e4b';
export const SMALL_MODEL = 'gemma4:e2b';

/** Matched on the exact site or anything under it. */
export const DEFAULT_BLOCKED_SITES = [
  'chase.com', 'bankofamerica.com', 'wellsfargo.com', 'citi.com', 'citibank.com', 'capitalone.com',
  'usbank.com', 'pnc.com', 'truist.com', 'td.com', 'tdbank.com', 'ally.com', 'usaa.com', 'navyfederal.org',
  'penfed.org', 'schwab.com', 'fidelity.com', 'vanguard.com', 'etrade.com', 'robinhood.com', 'sofi.com',
  'chime.com', 'discover.com', 'americanexpress.com', 'marcus.com', 'synchrony.com', 'firstcitizens.com',
  'regions.com', 'huntington.com', 'citizensbank.com', '53.com', 'key.com', 'mtb.com', 'paypal.com',
  'venmo.com', 'cash.app', 'zellepay.com', 'wise.com', 'plaid.com', 'creditkarma.com', 'experian.com',
  'equifax.com', 'transunion.com', 'coinbase.com', 'mercury.com', 'relayfi.com', 'novo.co', 'mypay.dfas.mil',
  'irs.gov', 'turbotax.intuit.com', 'studentaid.gov', '1password.com', 'bitwarden.com', 'lastpass.com',
  'dashlane.com', 'pass.proton.me', 'account.proton.me', 'passwords.google.com', 'accounts.google.com', 'login.microsoftonline.com',
  'login.live.com', 'appleid.apple.com', 'account.apple.com',
];

/**
 * Matched anywhere in an app name or window title.
 * Short bank names stay out on purpose. "Chase" would also hide "Purchase order".
 */
export const DEFAULT_BLOCKED_WINDOWS = [
  'Bank of America', 'Wells Fargo', 'Capital One', 'Navy Federal', 'Chase Online', 'Chase Bank', 'USAA',
  'Online Banking', 'PayPal', '1Password', 'Bitwarden', 'KeePass', 'LastPass', 'Proton Pass', 'Dashlane',
  'Credential Manager', 'Windows Security', 'InPrivate', 'Incognito', 'Private Browsing',
];

export const homeDir = () => process.env.VITOZ_HOME || join(homedir(), 'VitozMemory');
const file = () => join(homeDir(), 'config.json');

function defaultRawDir() {
  return process.platform === 'win32' && existsSync('K:\\') ? 'K:\\VitozMemory\\raw' : join(homeDir(), 'raw');
}

function defaultRoots() {
  const names = ['developer', 'dev', 'code', 'projects', 'source/repos', 'repos'];
  return ['', 'Documents', 'OneDrive/Documents']
    .flatMap((base) => names.map((n) => join(homedir(), base, n)))
    .filter((p) => existsSync(p));
}

export function defaults(): Config {
  return {
    key: randomBytes(24).toString('base64url'),
    recorderKey: randomBytes(24).toString('base64url'),
    port: 3737,
    recorder: '',
    recorderArgs: [],
    rawDir: defaultRawDir(),
    rawDays: 7,
    keepScreenshots: false,
    audio: true,
    music: true,
    spotifyClientId: '',
    audioEngine: '',
    quiet: { on: true, from: '04:00', to: '10:00' },
    blockedSites: [...DEFAULT_BLOCKED_SITES],
    blockedWindows: [...DEFAULT_BLOCKED_WINDOWS],
    projectRoots: defaultRoots(),
    projects: [],
    agentApps: [],
    // Off until you ask for them. A wrong note is worse than none.
    notes: { on: false, at: '04:15', model: DEFAULT_MODEL },
    tools: false,
    phone: false,
    phoneKey: randomBytes(24).toString('base64url'),
    phoneOpen: false,
  };
}

/** Writes to a side file first, so a crash can never leave half a file behind. */
export function writeJson(path: string, value: unknown) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}

export function loadConfig(): Config {
  mkdirSync(homeDir(), { recursive: true });
  let saved: Partial<Config> = {};
  if (existsSync(file())) {
    try {
      saved = JSON.parse(readFileSync(file(), 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      // Stopping is safer than recording with a block list we could not read.
      throw new Error(`Could not read ${file()}. Fix or delete it. ${(e as Error).message}`);
    }
  }
  const config = { ...defaults(), ...saved };
  if (JSON.stringify(saved) !== JSON.stringify(config)) writeJson(file(), config);
  return config;
}

/** For tools that only look. It never writes, and a file it can't read means no. */
export function toolsOn(): boolean {
  try { return JSON.parse(readFileSync(file(), 'utf8').replace(/^\uFEFF/, '')).tools === true; } catch { return false; }
}

export const saveConfig = (config: Config) => writeJson(file(), config);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function cleanSite(raw: string): string {
  return raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[/?#:].*$/, '');
}

const lines = (v: unknown, max: number) =>
  Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter((x) => x && x.length <= 200))].slice(0, max) : null;

/** Takes only the settings the page may change, and checks each one. Returns an error to show, or null. */
export function applySettings(config: Config, input: any): string | null {
  const next: Partial<Config> = {};
  if (input?.quiet) {
    const { on, from, to } = input.quiet;
    if (!TIME.test(from) || !TIME.test(to)) return 'Quiet hours need a start and an end time.';
    if (on && from === to) return 'Quiet hours start and end at the same time.';
    next.quiet = { on: !!on, from, to };
  }
  if ('blockedSites' in (input ?? {})) {
    const sites = lines(input.blockedSites, 1000);
    if (!sites) return 'The site list could not be read.';
    const clean = sites.map(cleanSite);
    const bad = clean.find((s) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s));
    if (bad !== undefined) return `"${bad || 'blank'}" is not a site. Use a name like chase.com.`;
    next.blockedSites = [...new Set(clean)];
  }
  if ('blockedWindows' in (input ?? {})) {
    const windows = lines(input.blockedWindows, 1000);
    if (!windows) return 'The window list could not be read.';
    const short = windows.find((w) => w.replace(/::/g, '').trim().length < 3);
    if (short) return `"${short}" is too short. It would hide almost everything.`;
    next.blockedWindows = windows;
  }
  if ('agentApps' in (input ?? {})) {
    const words = lines(input.agentApps, 100);
    if (!words) return 'The agent list could not be read.';
    const short = words.find((w) => w.length < 3);
    if (short) return `"${short}" is too short. It would match almost every window.`;
    next.agentApps = words;
  }
  if ('projectRoots' in (input ?? {})) {
    const roots = lines(input.projectRoots, 20);
    if (!roots) return 'The folder list could not be read.';
    const missing = roots.find((r) => !existsSync(r));
    if (missing) return `There is no folder at ${missing}`;
    next.projectRoots = roots;
  }
  if ('projects' in (input ?? {})) {
    if (!Array.isArray(input.projects)) return 'The project list could not be read.';
    next.projects = input.projects.slice(0, 200)
      .map((p: any) => ({ name: String(p?.name ?? '').trim().slice(0, 80), words: lines(p?.words, 20) ?? [] }))
      .filter((p: ProjectRule) => p.name);
    const weak = next.projects!.flatMap((p) => p.words).find((w) => w.length < 3);
    if (weak) return `"${weak}" is too short to find a project by.`;
  }
  if (input?.notes) {
    const { on, at, model } = { ...config.notes, ...input.notes };
    if (!TIME.test(at)) return 'Notes need a time to start.';
    if (!/^[a-z0-9][\w./-]*(:[\w.-]+)?$/i.test(model) || model.length > 120) return 'That is not a model name.';
    if (/[:-]cloud$/i.test(model)) return 'That model runs in the cloud. Pick one that runs on this PC.';
    if (isRemote(model) && !mayUse(model)) return 'That model may keep what it is sent. Pick another one.';
    next.notes = { on: !!on, at, model };
  }
  for (const k of ['keepScreenshots', 'audio', 'music', 'tools', 'phone'] as const) {
    if (k in (input ?? {})) next[k] = !!input[k];
  }
  if ('spotifyClientId' in (input ?? {})) {
    const id = String(input.spotifyClientId ?? '').trim();
    if (id && !/^[a-z0-9]{16,64}$/i.test(id)) return 'That is not a Spotify client ID.';
    next.spotifyClientId = id;
  }
  Object.assign(config, next);
  return null;
}

export const rootName = (p: string) => basename(p);
