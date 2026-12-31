import type { Config } from './config.ts';
import { appName, isBlocked } from './classify.ts';
import { scrub } from './evidence.ts';
import type { Ledger } from './ledger.ts';
import { SEC } from './time.ts';

/** One Windows media session, as the reader reports it. */
export type Snap = {
  app: string; title: string; artist: string; album: string; type: string; status: string;
  positionMs: number; durationMs: number; foregroundApp: string; foregroundTitle: string;
};
export type Service = 'spotify' | 'youtube-music';
export type OpenPlay = {
  id: number; key: string; song: string; artist: string; app: string; service: Service;
  start: number; last: number; positionMs: number; durationMs: number; playedMs: number;
  paused: boolean; foregroundApp: string; foregroundTitle: string;
};

/** How often Windows is asked what is playing. Short enough to catch a skip. */
export const EVERY = 2 * SEC;
/** Near the end of the track counts as finished, not skipped. */
export const END_SLACK = 8 * SEC;
export const END_PCT = 0.92;
/** A play this short with no duration is treated as a skip when the track changes. */
const SHORT = 30 * SEC;

const BROWSER = /chrome|brave|edge|firefox|opera|vivaldi|chromium/i;
const YTM_APP = /youtube.?music|youtubemusic/i;
const SPOTIFY_APP = /spotify/i;

/** "SpotifyAB.SpotifyMusic_abc!Spotify" and "Chrome.exe" both become a plain name. */
export const playerName = (id: string) => appName((id.split('!').pop() || id).replace(/\.[A-Z0-9]{20,}$/, ''));

export function readSnaps(line: string): Snap[] | null {
  try {
    const v = JSON.parse(line);
    if (!Array.isArray(v)) return null;
    return v.map((x) => ({
      app: String(x.app ?? ''), title: String(x.title ?? '').trim(), artist: String(x.artist ?? '').trim(),
      album: String(x.album ?? '').trim(), type: String(x.type ?? ''), status: String(x.status ?? 'Playing'),
      positionMs: Math.max(0, Number(x.positionMs) || 0), durationMs: Math.max(0, Number(x.durationMs) || 0),
      foregroundApp: String(x.foregroundApp ?? ''), foregroundTitle: String(x.foregroundTitle ?? '').trim(),
    })).filter((x) => x.title);
  } catch { return null; }
}

/** Spotify desktop or web, YouTube Music in a browser or as its own app. Other players are left out. */
export function serviceOf(s: Pick<Snap, 'app' | 'type' | 'album' | 'foregroundTitle' | 'title'>): Service | null {
  const app = `${s.app} ${playerName(s.app)}`;
  const words = `${s.foregroundTitle} ${s.album} ${s.title}`;
  if (SPOTIFY_APP.test(app) || /spotify/i.test(words)) return 'spotify';
  if (YTM_APP.test(app) || /youtube music/i.test(words)) return 'youtube-music';
  // Background YTM in a browser still reports PlaybackType Music. Videos stay out.
  if (BROWSER.test(app) && /^music$/i.test(s.type)) return 'youtube-music';
  return null;
}

export function naturalEnd(positionMs: number, durationMs: number, playedMs: number): boolean {
  if (durationMs > 0) return positionMs >= durationMs - END_SLACK || positionMs / durationMs >= END_PCT;
  return playedMs >= 90 * SEC;
}

export function skipAt(positionMs: number, durationMs: number, playedMs: number): { skipped: boolean; skipMs: number; skipPct: number | null } {
  const skipMs = durationMs > 0 ? Math.min(positionMs, durationMs) : Math.max(positionMs, playedMs);
  const skipPct = durationMs > 0 ? Math.round((skipMs / durationMs) * 1000) / 10 : null;
  const skipped = durationMs > 0 ? !naturalEnd(positionMs, durationMs, playedMs) : playedMs > 0 && playedMs < SHORT;
  return { skipped, skipMs, skipPct };
}

const keyOf = (s: Snap) => `${playerName(s.app)}\0${s.title}\0${s.artist}`;
const clean = (s: string, n: number) => scrub(s).slice(0, n);

/** Turns a stream of Windows snapshots into plays, pauses and skips. */
export class Sessions {
  open = new Map<string, OpenPlay>();
  ledger: Ledger;
  config: Config;
  listening: () => boolean;

  constructor(config: Config, ledger: Ledger, listening: () => boolean) {
    this.config = config;
    this.ledger = ledger;
    this.listening = listening;
  }

  take(list: Snap[], now: number) {
    if (!this.config.music || !this.listening()) return this.flush(now);
    const seen = new Set<string>();
    for (const raw of list) {
      const service = serviceOf(raw);
      if (!service) continue;
      const app = playerName(raw.app);
      seen.add(app);
      const song = clean(raw.title, 200);
      const artist = clean(raw.artist, 200);
      if (!song || isBlocked(this.config, app, `${artist} ${song}`, null)) continue;
      const key = `${app}\0${song}\0${artist}`;
      const playing = /^playing$/i.test(raw.status);
      const paused = /^paused$/i.test(raw.status);
      const current = [...this.open.values()].find((p) => p.app === app);
      if (current && current.key !== key) this.close(current, now, true);
      let play = this.open.get(key);
      if (!play) {
        if (!playing && !paused) continue;
        play = this.start(raw, { key, song, artist, app, service }, now);
      }
      this.touch(play, raw, now, playing, paused);
    }
    for (const play of [...this.open.values()]) {
      if (!seen.has(play.app)) this.close(play, now, false);
    }
  }

  flush(now: number) {
    for (const play of [...this.open.values()]) this.close(play, now, false);
  }

  private start(raw: Snap, id: { key: string; song: string; artist: string; app: string; service: Service }, now: number): OpenPlay {
    const fg = this.foreground(raw);
    const during = this.ledger.during(now);
    const row = this.ledger.openPlay({
      start: now, song: id.song, artist: id.artist, app: id.app, service: id.service, album: clean(raw.album, 200) || null,
      durationMs: raw.durationMs || null, foregroundApp: fg.app, foregroundTitle: fg.title, during,
    });
    const play: OpenPlay = {
      id: row, key: id.key, song: id.song, artist: id.artist, app: id.app, service: id.service,
      start: now, last: now, positionMs: raw.positionMs, durationMs: raw.durationMs, playedMs: 0,
      paused: false, foregroundApp: fg.app ?? '', foregroundTitle: fg.title ?? '',
    };
    this.open.set(id.key, play);
    this.ledger.addEvent({ t: now, kind: 'start', play: row, song: id.song, artist: id.artist, app: id.app, service: id.service,
      positionMs: raw.positionMs, durationMs: raw.durationMs, foregroundApp: fg.app, foregroundTitle: fg.title });
    return play;
  }

  private touch(play: OpenPlay, raw: Snap, now: number, playing: boolean, paused: boolean) {
    const dt = Math.max(0, now - play.last);
    if (playing && !play.paused) play.playedMs += dt;
    if (raw.positionMs) play.positionMs = raw.positionMs;
    else if (playing) play.positionMs += dt;
    if (raw.durationMs) play.durationMs = raw.durationMs;
    const fg = this.foreground(raw);
    if (fg.app && (fg.app !== play.foregroundApp || fg.title !== play.foregroundTitle)) {
      play.foregroundApp = fg.app;
      play.foregroundTitle = fg.title ?? '';
      this.ledger.addEvent({ t: now, kind: 'foreground', play: play.id, song: play.song, artist: play.artist, app: play.app, service: play.service,
        positionMs: play.positionMs, durationMs: play.durationMs, foregroundApp: fg.app, foregroundTitle: fg.title });
    }
    if (paused && !play.paused) {
      play.paused = true;
      this.ledger.addEvent({ t: now, kind: 'pause', play: play.id, song: play.song, artist: play.artist, app: play.app, service: play.service,
        positionMs: play.positionMs, durationMs: play.durationMs, foregroundApp: fg.app, foregroundTitle: fg.title });
    } else if (playing && play.paused) {
      play.paused = false;
      this.ledger.addEvent({ t: now, kind: 'resume', play: play.id, song: play.song, artist: play.artist, app: play.app, service: play.service,
        positionMs: play.positionMs, durationMs: play.durationMs, foregroundApp: fg.app, foregroundTitle: fg.title });
    }
    play.last = now;
    this.ledger.touchPlay(play.id, { end: now, msPlayed: play.playedMs, durationMs: play.durationMs || null, positionMs: play.positionMs,
      foregroundApp: play.foregroundApp || null, foregroundTitle: play.foregroundTitle || null, during: this.ledger.during(now) });
  }

  private close(play: OpenPlay, now: number, changed: boolean) {
    const { skipped, skipMs, skipPct } = changed ? skipAt(play.positionMs, play.durationMs, play.playedMs) : { skipped: false, skipMs: play.positionMs, skipPct: play.durationMs ? Math.round((play.positionMs / play.durationMs) * 1000) / 10 : null };
    const ended = changed ? (skipped ? 'skip' : 'end') : (naturalEnd(play.positionMs, play.durationMs, play.playedMs) ? 'end' : 'stop');
    this.ledger.closePlay(play.id, {
      end: changed ? play.last : Math.max(play.last, now), msPlayed: play.playedMs, durationMs: play.durationMs || null,
      skipped: skipped ? 1 : 0, skipMs: skipped ? skipMs : null, skipPct: skipped ? skipPct : null, reasonEnd: ended,
    });
    this.ledger.addEvent({ t: now, kind: skipped ? 'skip' : ended === 'end' ? 'stop' : 'stop', play: play.id, song: play.song, artist: play.artist,
      app: play.app, service: play.service, positionMs: play.positionMs, durationMs: play.durationMs,
      foregroundApp: play.foregroundApp || null, foregroundTitle: play.foregroundTitle || null });
    this.open.delete(play.key);
  }

  private foreground(raw: Snap) {
    const app = raw.foregroundApp ? playerName(raw.foregroundApp) : '';
    const title = raw.foregroundTitle ? clean(raw.foregroundTitle, 200) : '';
    if (app && isBlocked(this.config, app, title, null)) return { app: app || null, title: null };
    return { app: app || null, title: title || null };
  }
}
