import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { KNOWN, plainName, useGames } from './classify.ts';
import type { Ledger } from './ledger.ts';
import { dayKey, MIN } from './time.ts';

/** Finds games by what is installed on this PC. No AI, and nothing leaves the PC. */
export type Installed = { title: string; build: string; dir: string };
type Scan = { title: string; build: string; exes: string[] };
type Scans = Record<string, Scan>;

/** Games whose launchers leave no list behind. The name on the left is the program's own file name. */
const FAMOUS: Record<string, string> = {
  'valorant-win64-shipping': 'VALORANT', 'league of legends': 'League of Legends', 'fortniteclient-win64-shipping': 'Fortnite',
  robloxplayerbeta: 'Roblox', 'minecraft.windows': 'Minecraft', overwatch: 'Overwatch 2', cs2: 'Counter-Strike 2', dota2: 'Dota 2', r5apex: 'Apex Legends', r5apex_dx12: 'Apex Legends',
  rocketleague: 'Rocket League', gta5: 'Grand Theft Auto V', gta5_enhanced: 'Grand Theft Auto V', rdr2: 'Red Dead Redemption 2', tslgame: 'PUBG: BATTLEGROUNDS', destiny2: 'Destiny 2', eldenring: 'ELDEN RING',
  genshinimpact: 'Genshin Impact', starrail: 'Honkai: Star Rail', zenlesszonezero: 'Zenless Zone Zero', wow: 'World of Warcraft', hearthstone: 'Hearthstone', 'diablo iv': 'Diablo IV', cod: 'Call of Duty',
  'marvel-win64-shipping': 'Marvel Rivals', rainbowsix: 'Rainbow Six Siege', rainbowsix_be: 'Rainbow Six Siege', helldivers2: 'HELLDIVERS 2', escapefromtarkov: 'Escape from Tarkov',
  discovery: 'THE FINALS', 'discovery-d': 'THE FINALS',
};
/** Steam also sells tools. */
const TOOL = /\b(redistributables?|proton|steam linux runtime|steamvr|dedicated server|sdk|soundtrack|wallpaper engine|blender|obs studio|krita|aseprite|godot|lossless scaling|borderless gaming|soundpad|rpg maker|gamemaker|driver booster|3dmark|benchmark|voicemod|virtual desktop|displayfusion|retroarch)\b/i;
const NOT_THE_GAME = /^(unins.*|.*(setup|install|installer|redist.*|crash.*|report(er|client)?|helper|handler|subprocess|launcher|prereq.*|updater?|server|bootstrap(per)?|editor|cleanup|touchup|config(urator)?)|(easyanticheat|eac|beservice|battleye|vc_?redist|dotnet|directx|dxsetup|cef|ffmpeg|7z|python|node|java|git|cmd|pwsh|powershell).*)$/i;
const SKIP = /^(_?commonredist|redist.*|content|paks|movies|locali[sz]ation|easyanticheat|battleye|directx|dotnet.*|__installer|node_modules|\..*)$/i;
/** Many games name their program like this, so the window title has to agree. */
const GENERIC = /^(game|client|app|main|start|engine|player|play|run|application|project\d*|shipping|win64|release)$/;

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clean = (s: string) => s.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const text = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const list = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
const field = (s: string, name: string) => new RegExp(`"${name}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'i').exec(s)?.[1].replace(/\\(.)/g, '$1') ?? '';

export function steamGames(steam: string): Record<string, Installed> {
  const out: Record<string, Installed> = {};
  const more = [...text(join(steam, 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/gi)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  for (const apps of new Set([steam, ...more].map((p) => join(p, 'steamapps')))) {
    for (const f of list(apps)) {
      if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
      const s = text(join(apps, f));
      const [title, dir] = [clean(field(s, 'name')), field(s, 'installdir')];
      if (!title || !dir || /[\\/]/.test(dir) || TOOL.test(title)) continue;
      out[`steam ${f.replace(/\D/g, '')}`] = { title, build: field(s, 'buildid'), dir: join(apps, 'common', dir) };
    }
  }
  return out;
}

export function epicGames(manifests: string): Record<string, Installed> {
  const out: Record<string, Installed> = {};
  for (const f of list(manifests)) {
    if (!/\.item$/i.test(f)) continue;
    try {
      const m = JSON.parse(text(join(manifests, f)));
      const kinds: string[] = Array.isArray(m.AppCategories) ? m.AppCategories.map(String) : [];
      const title = clean(String(m.DisplayName ?? ''));
      if (!title || !m.InstallLocation || !kinds.includes('games') || kinds.includes('addons') || TOOL.test(title)) continue;
      out[`epic ${String(m.AppName ?? f)}`] = { title, build: String(m.AppVersionString ?? ''), dir: String(m.InstallLocation) };
    } catch { /* half written by the launcher */ }
  }
  return out;
}

/** Xbox and Game Pass keep one folder for each game, named like the game. */
export function xboxGames(folder: string): Record<string, Installed> {
  return Object.fromEntries(list(folder).filter((n) => existsSync(join(folder, n, 'Content'))).map((n) => [`xbox ${n}`, { title: clean(n), build: '1', dir: join(folder, n, 'Content') }]));
}

/** The programs of one game. Stops early in a huge folder. */
export async function programsIn(dir: string): Promise<string[]> {
  const out = new Set<string>();
  let level = [dir];
  let left = 1500;
  for (let depth = 0; depth <= 6 && level.length && left > 0; depth++) {
    const next: string[] = [];
    for (const d of level) {
      if (left-- <= 0) break;
      for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory() && !SKIP.test(e.name)) next.push(join(d, e.name));
        else if (e.isFile() && /\.exe$/i.test(e.name)) {
          const n = e.name.slice(0, -4).toLowerCase();
          if (!NOT_THE_GAME.test(n) && !KNOWN(n)) out.add(n);
        }
      }
    }
    level = next;
  }
  return [...out].slice(0, 40);
}

const steamPath = () => new Promise<string | null>((r) => {
  execFile('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true, timeout: 5000, encoding: 'utf8' }, (e, out) => r(e ? null : /REG_SZ\s+(.+?)\s*$/m.exec(out)?.[1] ?? null));
});

export async function installed(): Promise<Record<string, Installed>> {
  if (process.platform !== 'win32') return {};
  const steam = await steamPath() ?? 'C:\\Program Files (x86)\\Steam';
  const drives = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((d) => `${d}:\\XboxGames`).filter((p) => existsSync(p));
  return Object.assign({}, steamGames(steam), epicGames(join(process.env.ProgramData ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')), ...drives.map(xboxGames));
}

const read = <T>(ledger: Ledger, key: string, none: T): T => JSON.parse(ledger.get(key) ?? 'null') ?? none;

/** Which game a program is. Two games can share a program name, and then the window title decides. */
function lookup(scans: Scans) {
  const by = new Map<string, Set<string>>();
  const add = (exe: string, title: string) => { if (!by.has(exe)) by.set(exe, new Set()); by.get(exe)!.add(title); };
  for (const s of Object.values(scans)) for (const e of s.exes) add(e, s.title);
  for (const [exe, title] of Object.entries(FAMOUS)) if (!by.has(exe)) add(exe, title);
  return {
    find(exe: string, title: string): string | null {
      const t = plain(title);
      if (/^javaw?$/.test(exe) && /^minecraft\b/.test(t)) return 'Minecraft';
      const all = [...(by.get(exe) ?? [])];
      if (all.length === 1 && !GENERIC.test(exe)) return all[0];
      return all.find((x) => plain(x) && ` ${t} `.includes(` ${plain(x)} `)) ?? null;
    },
    by,
  };
}

/** Teaches the reader the games it knows, and gives days already saved their real names too. */
export function applyGames(ledger: Ledger): void {
  const { find, by } = lookup(read<Scans>(ledger, 'games', {}));
  useGames(find);
  ledger.tx(() => {
    const seen = ledger.db.prepare('SELECT DISTINCT app, title FROM blocks').all() as { app: string; title: string | null }[];
    const put = ledger.db.prepare('UPDATE blocks SET app=? WHERE app=? AND title IS ?');
    for (const b of seen) {
      const exe = b.app.toLowerCase();
      if (!by.has(exe) && !/^javaw?$/.test(exe)) continue;
      const title = find(exe, b.title ?? '');
      if (title && title !== b.app) put.run(title, b.app, b.title);
    }
  });
}

/** Looks at what is installed. Only a new game or a new version of one is opened, and one you removed keeps its name. */
export async function lookForGames(ledger: Ledger, now: Record<string, Installed> | null = null): Promise<number> {
  const scans = read<Scans>(ledger, 'games', {});
  let fresh = 0;
  for (const [key, g] of Object.entries(now ?? await installed())) {
    if (scans[key]?.build === g.build && scans[key].title === g.title && scans[key].exes.length) continue;
    const exes = await programsIn(g.dir);
    // An update can rename the program. The old name still stands in the days before it.
    scans[key] = { title: g.title, build: g.build, exes: [...new Set([...exes, ...(scans[key]?.exes ?? [])])] };
    fresh++;
  }
  if (fresh) { ledger.set('games', JSON.stringify(scans)); applyGames(ledger); }
  return fresh;
}

/** Names the AI pointed at while it wrote notes. */
export function addFound(ledger: Ledger, names: string[]): void {
  const had = read<string[]>(ledger, 'games found', []);
  const all = [...new Set([...had, ...names])];
  if (all.length > had.length) ledger.set('games found', JSON.stringify(all));
}

export const said = (ledger: Ledger) => read<Record<string, boolean>>(ledger, 'games said', {});
/** Your word wins over everything else. Null takes it back. Tells what you had said before, for the undo. */
export function sayGame(ledger: Ledger, name: string, yes: boolean | null): boolean | null {
  const s = said(ledger);
  const was = s[name] ?? null;
  if (yes === null) delete s[name]; else s[name] = yes;
  ledger.set('games said', JSON.stringify(s));
  return was;
}

export function gameNames(ledger: Ledger): Set<string> {
  const names = new Set<string>(['Minecraft', ...Object.values(FAMOUS), ...Object.values(read<Scans>(ledger, 'games', {})).map((s) => s.title), ...read<string[]>(ledger, 'games found', [])]);
  for (const [name, yes] of Object.entries(said(ledger))) yes ? names.add(name) : names.delete(name);
  return names;
}

export type Played = { day: string; name: string; start: number; end: number };
/** Every stretch in a game, from the lasting record, so days whose raw data is gone count too. */
export function played(ledger: Ledger, from: number, to: number): Played[] {
  const names = gameNames(ledger);
  return ledger.blocks(from, to).filter((b) => b.kind === 'active' && names.has(b.app))
    .map((b) => ({ day: dayKey(b.start), name: b.app, start: Math.max(b.start, from), end: Math.min(b.end, to) }));
}

/** Apps that could be a game nobody told us about. */
export function maybeGames(ledger: Ledger, from: number, to: number): string[] {
  const names = gameNames(ledger);
  const ms = new Map<string, number>();
  for (const b of ledger.blocks(from, to)) if (b.kind === 'active' && !names.has(b.app) && !KNOWN(b.app.toLowerCase()) && !plainName.has(b.app)) ms.set(b.app, (ms.get(b.app) ?? 0) + b.end - b.start);
  return [...ms].filter(([, n]) => n >= 5 * MIN).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n]) => n);
}
