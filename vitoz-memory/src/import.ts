import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import type { IncomingPlay, Ledger } from './ledger.ts';

export type ImportSummary = {
  kind: string; files: number; seen: number; added: number; matched: number; kept: number; skipped: number; note: string | null;
};

const SKIP_END = /^(fwdbtn|backbtn|endplay|logout|unexpected-exit|unexpected-exit-while-paused)$/i;
const MIN_PLAY = 1000;

export function norm(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function videoId(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.searchParams.get('v') || /\/watch\/([^/?]+)/.exec(u.pathname)?.[1] || null;
  } catch { return /[?&]v=([\w-]{6,})/.exec(url)?.[1] ?? null; }
}

/** Spotify Extended streaming history. `ts` is when the track stopped. Podcasts and tiny rows are left out. */
export function parseSpotifyHistory(raw: unknown): IncomingPlay[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: IncomingPlay[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as Record<string, unknown>;
    const uri = String(row.spotify_track_uri ?? '');
    const song = String(row.master_metadata_track_name ?? '').trim();
    const artist = String(row.master_metadata_album_artist_name ?? '').trim();
    if (!song || !uri.startsWith('spotify:track:')) continue;
    const ms = Math.max(0, Number(row.ms_played) || 0);
    if (ms < MIN_PLAY) continue;
    const end = Date.parse(String(row.ts ?? ''));
    if (!Number.isFinite(end)) continue;
    const start = end - ms;
    const reasonEnd = row.reason_end == null ? null : String(row.reason_end);
    const skippedFlag = row.skipped === true || row.skipped === 1;
    const skipped = skippedFlag || (!!reasonEnd && SKIP_END.test(reasonEnd) && reasonEnd !== 'endplay') ? 1 : 0;
    const trackId = uri;
    out.push({
      start, end, song, artist, app: 'Spotify', source: 'import', service: 'spotify',
      album: row.master_metadata_album_album_name ? String(row.master_metadata_album_album_name) : null,
      trackId, skipped, skipMs: skipped ? ms : null, skipPct: null, durationMs: null, msPlayed: ms,
      reasonStart: row.reason_start == null ? null : String(row.reason_start), reasonEnd,
      shuffle: row.shuffle === true ? 1 : row.shuffle === false ? 0 : null,
      importKey: `spotify:${String(row.ts)}:${trackId}:${ms}`,
    });
  }
  return out;
}

/** Older Spotify account data: endTime, artistName, trackName, msPlayed. */
export function parseSpotifyAccount(raw: unknown): IncomingPlay[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: IncomingPlay[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as Record<string, unknown>;
    const song = String(row.trackName ?? '').trim();
    const artist = String(row.artistName ?? '').trim();
    const ms = Math.max(0, Number(row.msPlayed) || 0);
    if (!song || ms < MIN_PLAY) continue;
    const end = Date.parse(String(row.endTime ?? '').replace(' ', 'T') + (String(row.endTime ?? '').includes('T') ? '' : 'Z'));
    const stamp = Number.isFinite(end) ? end : Date.parse(String(row.endTime ?? ''));
    if (!Number.isFinite(stamp)) continue;
    out.push({
      start: stamp - ms, end: stamp, song, artist, app: 'Spotify', source: 'import', service: 'spotify',
      msPlayed: ms, importKey: `spotify-short:${String(row.endTime)}:${song}:${artist}:${ms}`,
    });
  }
  return out;
}

function isYtm(row: Record<string, unknown>): boolean {
  const header = String(row.header ?? '');
  const url = String(row.titleUrl ?? '');
  const products = Array.isArray(row.products) ? row.products.map(String).join(' ') : '';
  return /youtube music/i.test(header) || /music\.youtube\.com/i.test(url) || /youtube music/i.test(products);
}

/** Google Takeout watch-history.json. Only YouTube Music entries are kept. */
export function parseTakeout(raw: unknown): IncomingPlay[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: IncomingPlay[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as Record<string, unknown>;
    if (!isYtm(row)) continue;
    const title = String(row.title ?? '').replace(/^Watched\s+/i, '').trim();
    if (!title || /^a video that has been removed$/i.test(title)) continue;
    const start = Date.parse(String(row.time ?? ''));
    if (!Number.isFinite(start)) continue;
    const sub = Array.isArray(row.subtitles) ? row.subtitles[0] as Record<string, unknown> | undefined : undefined;
    const artist = String(sub?.name ?? '').replace(/\s+-\s+Topic$/i, '').trim();
    const id = videoId(String(row.titleUrl ?? ''));
    out.push({
      start, end: start + 1000, song: title, artist, app: 'YouTube Music', source: 'import', service: 'youtube-music',
      trackId: id ? `ytm:${id}` : null, importKey: `ytm:${String(row.time)}:${id ?? `${title}:${artist}`}`,
    });
  }
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  let list;
  try { list = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.json$/i.test(e.name)) out.push(p);
  }
  return out;
}

function unzip(zip: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'vitoz-takeout-'));
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dir.replace(/'/g, "''")}' -Force`], { windowsHide: true, timeout: 120_000 });
  } else {
    execFileSync('unzip', ['-o', zip, '-d', dir], { timeout: 120_000 });
  }
  return dir;
}

function filesOf(path: string): { files: string[]; tmp: string | null } {
  if (!existsSync(path)) throw new Error(`There is no file at ${path}`);
  const st = statSync(path);
  if (st.isFile() && extname(path).toLowerCase() === '.zip') {
    const tmp = unzip(path);
    return { files: walk(tmp), tmp };
  }
  if (st.isFile()) return { files: [path], tmp: null };
  return { files: walk(path), tmp: null };
}

function kindOf(file: string, data: unknown): 'spotify' | 'spotify-short' | 'takeout' | null {
  const name = basename(file);
  if (/watch-history\.json$/i.test(name)) return 'takeout';
  if (/Streaming_History_Audio/i.test(name) || /^endsong/i.test(name)) return 'spotify';
  if (/StreamingHistory_music/i.test(name)) return 'spotify-short';
  if (Array.isArray(data) && data[0] && typeof data[0] === 'object') {
    const row = data[0] as Record<string, unknown>;
    if ('spotify_track_uri' in row || 'master_metadata_track_name' in row) return 'spotify';
    if ('trackName' in row && 'msPlayed' in row) return 'spotify-short';
    if ('header' in row && 'titleUrl' in row) return 'takeout';
  }
  return null;
}

function parseFile(file: string): { kind: string; plays: IncomingPlay[] } | null {
  let data: unknown;
  try { data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
  const kind = kindOf(file, data);
  if (kind === 'spotify') return { kind, plays: parseSpotifyHistory(data) };
  if (kind === 'spotify-short') return { kind, plays: parseSpotifyAccount(data) };
  if (kind === 'takeout') return { kind, plays: parseTakeout(data) };
  return null;
}

/** Reads a file, a folder, or a zip. Safe to run twice: the same listen is not stored again. */
export function importHistory(ledger: Ledger, path: string, now = Date.now()): ImportSummary {
  const { files, tmp } = filesOf(path);
  const sum: ImportSummary = { kind: 'history', files: 0, seen: 0, added: 0, matched: 0, kept: 0, skipped: 0, note: null };
  const kinds = new Set<string>();
  try {
    ledger.tx(() => {
      for (const file of files) {
        const got = parseFile(file);
        if (!got) continue;
        sum.files++;
        kinds.add(got.kind);
        for (const p of got.plays) {
          sum.seen++;
          const r = ledger.takePlay(p);
          if (r === 'added') sum.added++;
          else if (r === 'matched') sum.matched++;
          else sum.kept++;
          if (p.skipped) sum.skipped++;
        }
      }
    });
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
  sum.kind = [...kinds].join('+') || 'history';
  if (!sum.files) sum.note = 'No Spotify or YouTube Music history file was found.';
  ledger.saveImport({ t: now, kind: sum.kind, files: sum.files, seen: sum.seen, added: sum.added, matched: sum.matched, skipped: sum.skipped, note: sum.note });
  return sum;
}
