import { createHash, randomBytes } from 'node:crypto';
import type { Config } from './config.ts';
import type { Ledger, TopRow, TrackRow } from './ledger.ts';
import { deleteSecret, readJsonSecret, writeJsonSecret } from './secrets.ts';
import { MIN, SEC } from './time.ts';

export const SCOPES = [
  'user-read-recently-played', 'user-top-read', 'user-library-read',
  'playlist-read-private', 'playlist-read-collaborative',
].join(' ');
export const REDIRECT_PATH = '/spotify/callback';
const TOKEN = 'spotify';
const AUTH = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SYNC_EVERY = 30 * MIN;
const ARTIST_CAP = 40;

type Tokens = { access: string; refresh: string; expires: number; scope: string };
type Pending = { verifier: string; redirect: string; exp: number };
const PENDING_MS = 10 * MIN;
const PENDING_KEY = 'spotifyPending';

export function redirectUri(port: number) {
  return `http://127.0.0.1:${port}${REDIRECT_PATH}`;
}

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge, state: randomBytes(16).toString('base64url') };
}

export function authorizeUrl(clientId: string, port: number, challenge: string, state: string) {
  const q = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(port),
    scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge, state,
  });
  return `${AUTH}?${q}`;
}

function tokens(): Tokens | null { return readJsonSecret<Tokens>(TOKEN); }
function saveTokens(t: Tokens) { writeJsonSecret(TOKEN, t); }

async function postForm(url: string, body: Record<string, string>) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  if (!r.ok) throw new Error(json?.error_description || json?.error || `Spotify answered ${r.status}`);
  return json;
}

export class Spotify {
  config: Config;
  ledger: Ledger;
  log: (line: string) => void;
  syncing = false;
  nextSync = 0;
  problem: string | null = null;
  missing = new Set<string>();

  constructor(config: Config, ledger: Ledger, log: (line: string) => void = () => {}) {
    this.config = config;
    this.ledger = ledger;
    this.log = log;
  }

  get connected() { return !!tokens()?.refresh; }
  get clientId() { return this.config.spotifyClientId.trim(); }

  status() {
    return {
      clientId: !!this.clientId, connected: this.connected, problem: this.problem,
      lastSync: Number(this.ledger.get('spotifySync')) || null, redirect: redirectUri(this.config.port),
      missing: [...this.missing],
    };
  }

  begin(): string {
    if (!this.clientId) throw new Error('Save a Spotify client ID first.');
    const { verifier, challenge, state } = pkce();
    const pending = this.pendingMap();
    pending[state] = { verifier, redirect: redirectUri(this.config.port), exp: Date.now() + PENDING_MS };
    this.savePending(pending);
    return authorizeUrl(this.clientId, this.config.port, challenge, state);
  }

  /** True only for a login that was started from this page and is still waiting. */
  expects(state: string | null): boolean {
    const hit = state ? this.pendingMap()[state] : undefined;
    return !!hit && hit.exp >= Date.now();
  }

  /** Looks up the one-time PKCE secret by Spotify's state, then spends it. */
  takePending(state: string | null): Pending {
    if (!state) throw new Error('The Spotify answer did not match this PC.');
    const pending = this.pendingMap();
    const hit = pending[state];
    delete pending[state];
    this.savePending(pending);
    if (!hit || hit.exp < Date.now()) throw new Error('Start the Spotify connection from Settings.');
    return hit;
  }

  async finish(query: URLSearchParams) {
    const pending = this.takePending(query.get('state'));
    if (query.get('error')) throw new Error('Spotify was not connected.');
    const code = query.get('code');
    if (!code) throw new Error('Spotify did not send a code.');
    const got = await postForm(TOKEN_URL, {
      grant_type: 'authorization_code', code, redirect_uri: pending.redirect, client_id: this.clientId, code_verifier: pending.verifier,
    });
    saveTokens({
      access: String(got.access_token ?? ''), refresh: String(got.refresh_token ?? ''),
      expires: Date.now() + (Number(got.expires_in) || 3600) * SEC, scope: String(got.scope ?? SCOPES),
    });
    this.problem = null;
    this.log('spotify connected');
    await this.sync(true);
  }

  private pendingMap(): Record<string, Pending> {
    try {
      const raw = JSON.parse(this.ledger.get(PENDING_KEY) || '{}') as Record<string, Pending>;
      const now = Date.now();
      return Object.fromEntries(Object.entries(raw).filter(([, p]) => p && p.exp >= now && p.verifier && p.redirect));
    } catch { return {}; }
  }

  private savePending(pending: Record<string, Pending>) {
    this.ledger.set(PENDING_KEY, JSON.stringify(pending));
  }

  disconnect() {
    deleteSecret(TOKEN);
    this.problem = null;
    this.log('spotify disconnected');
  }

  async tick() {
    if (!this.connected || !this.clientId || this.syncing) return;
    if (Date.now() < this.nextSync) return;
    await this.sync(false);
  }

  async sync(force: boolean) {
    if (!this.connected || !this.clientId) return;
    if (this.syncing) return;
    this.syncing = true;
    try {
      this.missing.clear();
      await this.pullPlaylists();
      await this.pullLiked();
      await this.pullTops();
      await this.pullRecent();
      await this.pullGenres();
      this.ledger.set('spotifySync', String(Date.now()));
      this.problem = null;
      this.nextSync = Date.now() + SYNC_EVERY;
      this.log('spotify sync finished');
    } catch (e) {
      this.problem = (e as Error).message;
      this.nextSync = Date.now() + 5 * MIN;
      this.log(`spotify sync failed: ${this.problem}`);
      if (force) throw e;
    } finally {
      this.syncing = false;
    }
  }

  private async access(): Promise<string> {
    const t = tokens();
    if (!t?.refresh) throw new Error('Spotify is not connected.');
    if (t.access && Date.now() < t.expires - 30 * SEC) return t.access;
    const got = await postForm(TOKEN_URL, { grant_type: 'refresh_token', refresh_token: t.refresh, client_id: this.clientId });
    const next: Tokens = {
      access: String(got.access_token ?? ''), refresh: String(got.refresh_token || t.refresh),
      expires: Date.now() + (Number(got.expires_in) || 3600) * SEC, scope: String(got.scope ?? t.scope),
    };
    saveTokens(next);
    return next.access;
  }

  private async get(path: string, retried = false): Promise<any> {
    const url = path.startsWith('http') ? path : `${API}${path}`;
    const r = await fetch(url, { headers: { authorization: `Bearer ${await this.access()}` } });
    if (r.status === 401 && !retried) {
      const t = tokens();
      if (t) saveTokens({ ...t, expires: 0 });
      return this.get(path, true);
    }
    if (r.status === 429) {
      const wait = Math.min(60, Number(r.headers.get('retry-after')) || 2);
      await new Promise((ok) => setTimeout(ok, wait * SEC));
      return this.get(path, retried);
    }
    if (r.status === 403 || r.status === 404) {
      this.missing.add(path.split('?')[0]);
      return null;
    }
    if (!r.ok) throw new Error(`Spotify answered ${r.status}`);
    if (r.status === 204) return null;
    return r.json();
  }

  private async pages(path: string): Promise<any[]> {
    const out: any[] = [];
    let next: string | null = path;
    while (next) {
      const page = await this.get(next);
      if (!page) break;
      out.push(...(page.items ?? []));
      next = page.next ?? null;
    }
    return out;
  }

  private trackOf(item: any): { id: string | null; song: string; artist: string; album: string | null; duration: number | null; artists: { id: string; name: string }[] } | null {
    const t = item?.item ?? item?.track ?? item;
    if (!t || t.type === 'episode' || t.is_local) return null;
    const song = String(t.name ?? '').trim();
    if (!song) return null;
    const artists = (t.artists ?? []).map((a: any) => ({ id: String(a.id ?? ''), name: String(a.name ?? '') })).filter((a: any) => a.name);
    return { id: t.uri ?? t.id ?? null, song, artist: artists.map((a: any) => a.name).join(', '), album: t.album?.name ?? null, duration: t.duration_ms ?? null, artists };
  }

  private async pullPlaylists() {
    const lists = await this.pages('/me/playlists?limit=50');
    if (!lists.length && this.missing.has('/me/playlists')) return;
    const now = Date.now();
    for (const p of lists) {
      if (!p?.id) continue;
      let items = await this.pages(`/playlists/${p.id}/items?limit=50`);
      if (!items.length) items = await this.pages(`/playlists/${p.id}/tracks?limit=50`);
      const tracks: TrackRow[] = [];
      items.forEach((row, i) => {
        const t = this.trackOf(row);
        if (!t) return;
        tracks.push({ playlist: `spotify:${p.id}`, pos: i, track_id: t.id, song: t.song, artist: t.artist, album: t.album, duration_ms: t.duration, genres: null });
        t.artists.forEach((a) => { if (a.id) this.ledger.saveArtist(a.id, a.name, this.ledger.artist(a.id)?.genres ?? null, this.ledger.artist(a.id) ? now : 0); });
      });
      this.ledger.savePlaylist({ id: `spotify:${p.id}`, service: 'spotify', name: String(p.name ?? 'Playlist'), owner: p.owner?.display_name ?? null, snapshot: p.snapshot_id ?? null, synced: now }, tracks);
    }
  }

  private async pullLiked() {
    const items = await this.pages('/me/tracks?limit=50');
    if (!items.length && this.missing.has('/me/tracks')) return;
    this.ledger.saveLiked(items.map((row) => {
      const t = this.trackOf(row);
      if (!t?.id) return null;
      return { service: 'spotify', track_id: t.id, song: t.song, artist: t.artist, album: t.album, duration_ms: t.duration, added: row.added_at ? Date.parse(row.added_at) : null, genres: null };
    }).filter(Boolean) as any);
  }

  private async pullTops() {
    const now = Date.now();
    for (const span of ['short_term', 'medium_term', 'long_term'] as const) {
      for (const kind of ['tracks', 'artists'] as const) {
        const page = await this.get(`/me/top/${kind}?time_range=${span}&limit=50`);
        if (!page) continue;
        const rows: TopRow[] = (page.items ?? []).map((item: any, i: number) => ({
          span, kind: kind === 'tracks' ? 'track' : 'artist', rank: i + 1, item_id: item.uri ?? item.id ?? null,
          name: String(item.name ?? ''), artist: kind === 'tracks' ? (item.artists ?? []).map((a: any) => a.name).join(', ') : null,
          genres: Array.isArray(item.genres) && item.genres.length ? JSON.stringify(item.genres) : null, synced: now,
        })).filter((r: TopRow) => r.name);
        if (rows.length) this.ledger.saveTops(rows);
        if (kind === 'artists') for (const item of page.items ?? []) if (item.id) this.ledger.saveArtist(item.id, item.name, Array.isArray(item.genres) ? item.genres : null, now);
      }
    }
  }

  private async pullRecent() {
    const after = Number(this.ledger.get('spotifyRecent')) || 0;
    const page = await this.get(`/me/player/recently-played?limit=50${after ? `&after=${after}` : ''}`);
    if (!page) return;
    const rows = [];
    let latest = after;
    for (const row of page.items ?? []) {
      const t = this.trackOf(row);
      const played = Date.parse(row.played_at ?? '');
      if (!t || !Number.isFinite(played)) continue;
      latest = Math.max(latest, played);
      rows.push({ played_at: played, track_id: t.id, song: t.song, artist: t.artist, album: t.album, ms: t.duration });
      const end = played + (t.duration ?? 30_000);
      this.ledger.takePlay({
        start: played, end, song: t.song, artist: t.artist, app: 'Spotify', source: 'spotify', service: 'spotify',
        album: t.album, trackId: t.id, durationMs: t.duration, msPlayed: t.duration, importKey: `spotify-recent:${played}:${t.id ?? t.song}`,
      });
    }
    if (rows.length) this.ledger.saveRecent(rows);
    if (latest) this.ledger.set('spotifyRecent', String(latest));
  }

  /** Artist genres are stored when the API still returns them. A missing field is left empty. */
  private async pullGenres() {
    const ids = (this.ledger.db.prepare(`SELECT id FROM artists WHERE genres IS NULL OR genres = '[]' OR synced = 0 LIMIT ?`).all(ARTIST_CAP) as { id: string }[]);
    const now = Date.now();
    for (const { id } of ids) {
      const a = await this.get(`/artists/${id}`);
      if (!a) {
        this.ledger.saveArtist(id, this.ledger.artist(id)?.name ?? id, null, now);
        continue;
      }
      const genres = Array.isArray(a.genres) ? a.genres.map(String) : null;
      this.ledger.saveArtist(id, String(a.name ?? id), genres, now);
    }
  }
}
