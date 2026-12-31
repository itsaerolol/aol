import { readdirSync } from 'node:fs';
import type { Config, ProjectRule } from './config.ts';

const NAMES: Record<string, string> = {
  code: 'VS Code', 'code - insiders': 'VS Code', cursor: 'Cursor', devenv: 'Visual Studio', windowsterminal: 'Terminal',
  'windows terminal': 'Terminal', wt: 'Terminal', powershell: 'PowerShell', pwsh: 'PowerShell', cmd: 'Command Prompt',
  chrome: 'Chrome', 'google chrome': 'Chrome', msedge: 'Edge', 'microsoft edge': 'Edge', firefox: 'Firefox', brave: 'Brave',
  arc: 'Arc', explorer: 'File Explorer', 'windows explorer': 'File Explorer', notion: 'Notion', discord: 'Discord',
  slack: 'Slack', spotify: 'Spotify', steam: 'Steam', steamwebhelper: 'Steam', winword: 'Word', excel: 'Excel',
  powerpnt: 'PowerPoint', outlook: 'Outlook', olk: 'Outlook', onenote: 'OneNote', 'ms-teams': 'Teams', teams: 'Teams',
  zoom: 'Zoom', photoshop: 'Photoshop', 'adobe premiere pro': 'Premiere Pro', afterfx: 'After Effects', lightroom: 'Lightroom',
  resolve: 'DaVinci Resolve', blender: 'Blender', figma: 'Figma', obs64: 'OBS', claude: 'Claude', chatgpt: 'ChatGPT',
  obsidian: 'Obsidian', notepad: 'Notepad', 'notepad++': 'Notepad++', vlc: 'VLC', taskmgr: 'Task Manager',
  systemsettings: 'Settings', acrobat: 'Acrobat', unity: 'Unity', unrealeditor: 'Unreal Editor',
};

/** Names that are apps for sure, by their file name or the name shown. */
export const plainName = new Set([...Object.values(NAMES), 'Unknown app']);
export const KNOWN = (exe: string) => exe in NAMES;

let game: (exe: string, title: string) => string | null = () => null;
/** The games on this PC, so that a game shows under its own name and not the name of its file. */
export const useGames = (find: typeof game) => { game = find; };

export function appName(raw: string | null, title: string | null = ''): string {
  const base = (raw ?? '').trim().replace(/\.exe$/i, '');
  if (!base) return 'Unknown app';
  const known = NAMES[base.toLowerCase()];
  if (known) return known;
  const played = game(base.toLowerCase(), title ?? '');
  if (played) return played;
  return base === base.toLowerCase() ? base.charAt(0).toUpperCase() + base.slice(1) : base;
}

/** Pages that apps show inside themselves. Nobody visits these. */
export const INSIDE = ['steamloopback.host', 'xpui.app.spotify.com'];

export function siteOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[^/]+:\d+/.test(url) ? url : `https://${url}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (INSIDE.includes(host)) return null;
    return ['localhost', '127.0.0.1', '[::1]'].includes(host) && u.port ? `${host}:${u.port}` : host;
  } catch {
    return null;
  }
}

/** Second check, after the recorder's own. Anything it lets slip still stays out of the lasting record. */
export function isBlocked(config: Pick<Config, 'blockedSites' | 'blockedWindows'>, app: string, title: string, site: string | null) {
  if (site && config.blockedSites.some((s) => site === s || site.endsWith(`.${s}`))) return true;
  const [a, t] = [app.toLowerCase(), title.toLowerCase()];
  return config.blockedWindows.some((w) => {
    const p = w.trim().toLowerCase();
    if (!p) return false;
    const i = p.indexOf('::');
    if (i < 0) return a.includes(p) || t.includes(p);
    const [wa, wt] = [p.slice(0, i).trim(), p.slice(i + 2).trim()];
    return !!(wa || wt) && a.includes(wa) && t.includes(wt);
  });
}

/** Windows where AI agents write. What they did there is their work, not yours. */
const AGENT_APP = /^(claude|chatgpt|codex|gemini|copilot|perplexity|.*\b(agents?|claude|codex)\b.*|.*bot)$/i;
const AGENT_SITE = /^(claude\.ai|chatgpt\.com|chat\.openai\.com|gemini\.google\.com|copilot\.microsoft\.com|perplexity\.ai|jules\.google\.com|devin\.ai)$/;
const SHELLS = new Set(['Terminal', 'PowerShell', 'Command Prompt']);
const AGENT_SHELL = /\b(claude|codex|gemini)\b/i;
const EDITORS = new Set(['VS Code', 'Cursor']);
const AGENT_TAB = /^(claude code|claude|codex)\b(?!\.)/i;
export function isAgent(app: string, title: string, site: string | null, more: string[] = []): boolean {
  const has = (w: string) => { const p = w.trim().toLowerCase(); return p.length >= 3 && (app.toLowerCase().includes(p) || title.toLowerCase().includes(p)); };
  return AGENT_APP.test(app) || (!!site && AGENT_SITE.test(site)) || (SHELLS.has(app) && AGENT_SHELL.test(title)) || (EDITORS.has(app) && AGENT_TAB.test(title)) || more.some(has);
}

/** Windows where people and bots write to each other. */
const CHAT_APP = /^(discord|slack|teams|whatsapp|telegram|messenger)$/i;
const CHAT_SITE = /(^|\.)(discord\.com|slack\.com|teams\.microsoft\.com|web\.whatsapp\.com)$/i;
export const isChat = (app: string, site: string | null) => CHAT_APP.test(app) || CHAT_SITE.test(site ?? '');

/** Calls and online classes. Only here do the speakers carry people who are talking to you. */
export const isCall = (app: string, site: string | null) => /^(zoom|teams|webex|ciscowebex.*|skype)$/i.test(app)
  || /^(meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|(.+\.)?zoom\.us|(.+\.)?webex\.com)$/.test(site ?? '');

const CODING = new Set(['VS Code', 'Cursor', 'Visual Studio', 'Terminal', 'PowerShell', 'Command Prompt', 'File Explorer',
  'Notepad++', 'Unity', 'Unreal Editor', 'Blender', 'Claude']);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s: string) => new RegExp(`(^|[^a-z0-9])${escape(s.toLowerCase())}($|[^a-z0-9])`);

export type Seen = { app: string; title: string; url: string | null; path: string | null };

/** Works out the project from what is on screen. Your own words win over folder names. */
export class Projects {
  rules: { name: string; tests: RegExp[] }[] = [];
  folders: { name: string; test: RegExp; distinct: boolean }[] = [];
  roots: string[] = [];

  constructor(projects: ProjectRule[], roots: string[]) {
    this.rules = projects.map((p) => ({ name: p.name, tests: (p.words.length ? p.words : [p.name]).map(word) }));
    this.roots = roots.map((r) => `${r.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}/`);
    for (const root of roots) {
      try {
        for (const e of readdirSync(root, { withFileTypes: true })) {
          if (!e.isDirectory() || /^[.$_]/.test(e.name) || e.name === 'node_modules' || e.name.length < 3) continue;
          // A plain word like "notes" turns up in many page titles. A name like "my-app" does not.
          this.folders.push({ name: e.name, test: word(e.name), distinct: e.name.length >= 5 && /[-_\d]/.test(e.name) });
        }
      } catch { /* a folder that went away is not an error */ }
    }
    this.folders.sort((a, b) => b.name.length - a.name.length);
  }

  /** If a rule is named like the folder, both land on one project. */
  private named(name: string) {
    return this.rules.find((r) => r.tests.some((t) => t.test(name.toLowerCase())))?.name
      ?? this.folders.find((f) => f.name.toLowerCase() === name.toLowerCase())?.name ?? name;
  }

  find(s: Seen): string | null {
    const title = s.title.toLowerCase();
    const url = (s.url ?? '').toLowerCase();
    const path = (s.path ?? '').replace(/^file:\/+/, '').replace(/\\/g, '/').toLowerCase();
    const mine = this.rules.find((r) => r.tests.some((t) => t.test(title) || t.test(url) || t.test(path)));
    if (mine) return mine.name;
    for (const root of this.roots) {
      const i = path.indexOf(root);
      const name = i < 0 ? '' : path.slice(i + root.length).split('/')[0];
      if (name) return this.named(name);
    }
    const repo = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#]+)\/([^/?#]+)/.exec(url);
    if (repo && !['settings', 'orgs', 'topics', 'search', 'marketplace', 'notifications', 'users'].includes(repo[1])) {
      const known = this.named(repo[2]);
      if (known !== repo[2] || this.folders.some((f) => f.name.toLowerCase() === repo[2])) return known;
    }
    const coding = CODING.has(s.app);
    const folder = this.folders.find((f) => (coding || f.distinct) && f.test.test(title));
    return folder ? this.named(folder.name) : null;
  }
}
