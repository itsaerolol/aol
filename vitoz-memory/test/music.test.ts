import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ledger } from '../src/ledger.ts';
import { importHistory, parseSpotifyHistory, parseTakeout } from '../src/import.ts';
import { NowPlaying } from '../src/nowplaying.ts';
import { aboutPayload, createApp } from '../src/server.ts';
import { authorizeUrl, pkce, redirectUri, SCOPES, Spotify } from '../src/spotify.ts';
import { EVERY, naturalEnd, serviceOf, Sessions, skipAt } from '../src/session.ts';
import { testConfig, temp } from './helpers.ts';

const song = (over: Record<string, unknown> = {}) => ({
  app: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', title: 'Slow Rain', artist: 'The Paper Owls', album: 'Night',
  type: 'Music', status: 'Playing', positionMs: 0, durationMs: 180_000, foregroundApp: 'Code', foregroundTitle: 'main.ts', ...over,
});

test('knows Spotify and YouTube Music, and leaves other players out', () => {
  assert.equal(serviceOf(song()), 'spotify');
  assert.equal(serviceOf(song({ app: 'brave.exe', title: 'Slow Rain', foregroundTitle: 'Slow Rain - YouTube Music' })), 'youtube-music');
  assert.equal(serviceOf(song({ app: 'chrome.exe', type: 'Music', foregroundTitle: 'YouTube Music' })), 'youtube-music');
  assert.equal(serviceOf(song({ app: 'chrome.exe', type: 'Video', title: 'How to fix a bike', artist: 'Bike Time', foregroundTitle: 'How to fix a bike - YouTube' })), null);
  assert.equal(serviceOf(song({ app: 'vlc.exe', type: 'Music' })), null);
});

test('a track that changes before the end is a skip, with the place it stopped', () => {
  assert.equal(naturalEnd(175_000, 180_000, 175_000), true);
  assert.deepEqual(skipAt(42_000, 180_000, 42_000), { skipped: true, skipMs: 42_000, skipPct: 23.3 });
  assert.equal(skipAt(176_000, 180_000, 176_000).skipped, false);

  const ledger = new Ledger(':memory:');
  const c = testConfig();
  const s = new Sessions(c, ledger, () => true);
  const t = new Date(2026, 10, 10, 9).getTime();
  s.take([song({ positionMs: 0 })], t);
  s.take([song({ positionMs: 20_000, foregroundApp: 'chrome', foregroundTitle: 'Docs' })], t + 20_000);
  s.take([song({ title: 'Tin Roof', positionMs: 0 })], t + 42_000);
  s.take([song({ title: 'Tin Roof', positionMs: 178_000 })], t + 42_000 + 178_000);
  s.flush(t + 42_000 + 180_000);
  const plays = ledger.plays(t - 1, t + 400_000);
  assert.equal(plays.length, 2);
  assert.equal(plays[0].song, 'Slow Rain');
  assert.equal(plays[0].skipped, 1);
  assert.equal(plays[0].skip_ms, 20_000);
  assert.ok((plays[0].skip_pct ?? 0) > 10 && (plays[0].skip_pct ?? 0) < 30);
  assert.equal(plays[0].foreground_app, 'Chrome');
  assert.equal(plays[1].song, 'Tin Roof');
  assert.equal(plays[1].skipped, 0);
  const events = ledger.db.prepare('SELECT kind FROM play_events ORDER BY id').all() as { kind: string }[];
  assert.ok(events.some((e) => e.kind === 'skip'));
  assert.ok(events.some((e) => e.kind === 'foreground'));
  ledger.close();
});

test('pause and resume stay one play, and a blocked window is not named', () => {
  const ledger = new Ledger(':memory:');
  const c = testConfig();
  const n = new NowPlaying(c, ledger, () => true);
  const t = new Date(2026, 10, 10, 11).getTime();
  n.take([song({ foregroundApp: 'chrome', foregroundTitle: 'Bank of America' })], t);
  n.take([song({ status: 'Paused', positionMs: 10_000, foregroundApp: 'chrome', foregroundTitle: 'Bank of America' })], t + EVERY);
  n.take([song({ status: 'Playing', positionMs: 10_000, foregroundApp: 'chrome', foregroundTitle: 'Bank of America' })], t + 2 * EVERY);
  n.sessions.flush(t + 3 * EVERY);
  const plays = ledger.plays(t - 1, t + 10 * EVERY);
  assert.equal(plays.length, 1);
  assert.equal(plays[0].foreground_title, null);
  const kinds = (ledger.db.prepare('SELECT kind FROM play_events ORDER BY id').all() as { kind: string }[]).map((e) => e.kind);
  assert.ok(kinds.includes('pause') && kinds.includes('resume'));
  ledger.close();
});

test('reads Spotify extended history and YouTube Music takeout, and ignores the rest', () => {
  const spotify = parseSpotifyHistory([
    { ts: '2024-10-03T06:12:48Z', ms_played: 42_000, master_metadata_track_name: 'Slow Rain', master_metadata_album_artist_name: 'The Paper Owls',
      master_metadata_album_album_name: 'Night', spotify_track_uri: 'spotify:track:abc', reason_start: 'clickrow', reason_end: 'fwdbtn', skipped: true, shuffle: false },
    { ts: '2024-10-03T06:16:00Z', ms_played: 180_000, master_metadata_track_name: 'Tin Roof', master_metadata_album_artist_name: 'The Paper Owls',
      spotify_track_uri: 'spotify:track:def', reason_end: 'trackdone', skipped: false, shuffle: true },
    { ts: '2024-10-03T06:20:00Z', ms_played: 10_000, episode_name: 'News', spotify_episode_uri: 'spotify:episode:x', spotify_track_uri: null },
    { ts: '2024-10-03T06:21:00Z', ms_played: 200, master_metadata_track_name: 'Too short', master_metadata_album_artist_name: 'X', spotify_track_uri: 'spotify:track:zzz' },
  ]);
  assert.equal(spotify.length, 2);
  assert.equal(spotify[0].skipped, 1);
  assert.equal(spotify[0].end - spotify[0].start, 42_000);
  assert.equal(spotify[1].shuffle, 1);
  assert.ok(!JSON.stringify(spotify).includes('ip_addr'));

  const ytm = parseTakeout([
    { header: 'YouTube Music', title: 'Watched Slow Rain', titleUrl: 'https://music.youtube.com/watch?v=abc1234defg',
      subtitles: [{ name: 'The Paper Owls - Topic' }], time: '2025-04-28T12:23:47.000Z' },
    { header: 'YouTube', title: 'Watched How transformers work', titleUrl: 'https://www.youtube.com/watch?v=zzz', time: '2025-04-28T13:00:00.000Z' },
  ]);
  assert.equal(ytm.length, 1);
  assert.equal(ytm[0].song, 'Slow Rain');
  assert.equal(ytm[0].artist, 'The Paper Owls');
  assert.equal(ytm[0].trackId, 'ytm:abc1234defg');
});

test('import is idempotent and fills a live play instead of doubling it', () => {
  const ledger = new Ledger(':memory:');
  const dir = temp();
  mkdirSync(dir, { recursive: true });
  const liveStart = Date.parse('2024-10-03T06:12:06Z');
  ledger.openPlay({
    start: liveStart, song: 'Slow Rain', artist: 'The Paper Owls', app: 'Spotify', service: 'spotify', album: null,
    durationMs: 180_000, foregroundApp: 'Code', foregroundTitle: 'main.ts', during: 'VS Code',
  });
  ledger.closePlay(1, { end: liveStart + 42_000, msPlayed: 42_000, durationMs: 180_000, skipped: 1, skipMs: 42_000, skipPct: 23.3, reasonEnd: 'skip' });

  writeFileSync(join(dir, 'Streaming_History_Audio_2024.json'), JSON.stringify([
    { ts: '2024-10-03T06:12:48Z', ms_played: 42_000, master_metadata_track_name: 'Slow Rain', master_metadata_album_artist_name: 'The Paper Owls',
      master_metadata_album_album_name: 'Night', spotify_track_uri: 'spotify:track:abc', reason_start: 'clickrow', reason_end: 'fwdbtn', skipped: true, shuffle: false },
    { ts: '2024-10-03T07:00:00Z', ms_played: 200_000, master_metadata_track_name: 'Harbor Light', master_metadata_album_artist_name: 'Mina Vale',
      spotify_track_uri: 'spotify:track:ghi', reason_end: 'trackdone', skipped: false, shuffle: false },
  ]));
  writeFileSync(join(dir, 'watch-history.json'), JSON.stringify([
    { header: 'YouTube Music', title: 'Watched Night Bus', titleUrl: 'https://music.youtube.com/watch?v=nightbus1',
      subtitles: [{ name: 'Mina Vale - Topic' }], time: '2024-10-04T01:00:00.000Z' },
  ]));

  const first = importHistory(ledger, dir, liveStart);
  assert.equal(first.seen, 3);
  assert.equal(first.matched, 1);
  assert.equal(first.added, 2);
  const second = importHistory(ledger, dir, liveStart + 1);
  assert.equal(second.kept, 3);
  assert.equal(second.added, 0);
  const plays = ledger.plays(liveStart - 1, Date.parse('2024-10-05T00:00:00Z'));
  assert.equal(plays.length, 3);
  assert.equal(plays[0].track_id, 'spotify:track:abc');
  assert.equal(plays[0].album, 'Night');
  assert.equal(plays[0].foreground_app, 'Code');
  assert.equal(plays[0].skipped, 1);
  ledger.close();
});

test('old play rows stay when the music columns are added', () => {
  const ledger = new Ledger(':memory:');
  ledger.play({ song: 'Slow Rain', artist: 'The Paper Owls', app: 'Spotify' }, 1000, 15_000);
  const again = ledger.plays(0, 20_000);
  assert.equal(again[0].song, 'Slow Rain');
  ledger.close();
});

test('You payload builds from a DB that already has the new music tables', () => {
  const ledger = new Ledger(':memory:');
  const now = Date.now();
  ledger.db.prepare('INSERT INTO plays(start,end,song,artist,app,source,service,ms_played,skipped) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(now - 120_000, now - 60_000, 'Slow Rain', 'The Paper Owls', 'Spotify', 'session', 'spotify', 60_000, 1);
  ledger.saveHabits('2026-12-01', { day: '2026-12-01', games: [], words: 10, ms: 1000, talk: Array(24).fill(0), phrases: [], typing: Array(24).fill(0), songs: [] });
  ledger.savePlaylist({ id: 'spotify:night', service: 'spotify', name: 'Night', owner: null, snapshot: null, synced: now }, [
    { playlist: 'spotify:night', pos: 0, track_id: 'spotify:track:abc', song: 'Slow Rain', artist: 'The Paper Owls', album: 'Night', duration_ms: 180_000, genres: null },
  ]);
  ledger.saveLiked([{ service: 'spotify', track_id: 'spotify:track:abc', song: 'Slow Rain', artist: 'The Paper Owls', album: 'Night', duration_ms: 180_000, added: now, genres: null }]);
  ledger.saveTops([{ span: 'short_term', kind: 'track', rank: 1, item_id: 'spotify:track:abc', name: 'Slow Rain', artist: 'The Paper Owls', genres: null, synced: now }]);
  const payload = aboutPayload({ ledger, now: () => now, spotify: { status: () => ({ clientId: true, connected: true, problem: null, lastSync: now, redirect: '', missing: [] }) } as any });
  assert.equal(payload.music.songs[0].name, 'Slow Rain by The Paper Owls');
  assert.equal(payload.music.skips, 1);
  assert.equal(payload.library.playlists[0].name, 'Night');
  assert.equal(payload.library.liked, 1);
  assert.equal(payload.library.tops[0].name, 'Slow Rain');
  assert.equal(payload.range, 30);
  const week = aboutPayload({ ledger, now: () => now, spotify: { status: () => ({ clientId: true, connected: true, problem: null, lastSync: now, redirect: '', missing: [] }) } as any }, 7);
  assert.equal(week.range, 7);
  assert.ok(week.music.hours.every((n: number) => n <= 60 * 60_000));
  assert.equal(week.music.songs[0].name, 'Slow Rain by The Paper Owls');
  assert.doesNotThrow(() => JSON.stringify(payload));
  ledger.library = () => { throw new Error('library failed'); };
  const partial = aboutPayload({ ledger, now: () => now, spotify: { status: () => { throw new Error('spotify failed'); } } as any });
  assert.equal(partial.music.songs[0].name, 'Slow Rain by The Paper Owls');
  assert.deepEqual(partial.library.playlists, []);
  ledger.close();
});

test('Spotify login uses PKCE, a loopback redirect, and no client secret', () => {
  const { challenge, state } = pkce();
  const url = new URL(authorizeUrl('abcd1234abcd1234abcd1234abcd1234', 3737, challenge, state));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:3737/spotify/callback');
  assert.equal(redirectUri(3737), 'http://127.0.0.1:3737/spotify/callback');
  assert.match(SCOPES, /user-read-recently-played/);
  assert.match(SCOPES, /playlist-read-private/);
  assert.doesNotMatch(url.toString(), /client_secret/);
});

test('Spotify pending auth is keyed by state, expires, and can be used once', () => {
  process.env.VITOZ_HOME = temp();
  const ledger = new Ledger(':memory:');
  const spotify = new Spotify(testConfig({ spotifyClientId: 'abcd1234abcd1234abcd1234abcd1234', port: 3737 }), ledger);
  const first = new URL(spotify.begin());
  const second = new URL(spotify.begin());
  const state = first.searchParams.get('state')!;
  assert.ok(spotify.takePending(state).verifier);
  assert.throws(() => spotify.takePending(state), /Settings/);
  assert.throws(() => spotify.takePending('nope'), /Settings/);
  const later = second.searchParams.get('state')!;
  const pending = JSON.parse(ledger.get('spotifyPending')!);
  pending[later].exp = Date.now() - 1;
  ledger.set('spotifyPending', JSON.stringify(pending));
  assert.throws(() => spotify.takePending(later), /Settings/);
  ledger.close();
});

test('Spotify callback on 127.0.0.1 finishes login started from vitoz.localhost', async () => {
  process.env.VITOZ_HOME = temp();
  const ledger = new Ledger(':memory:');
  const config = testConfig({ spotifyClientId: 'abcd1234abcd1234abcd1234abcd1234', key: 'k'.repeat(32) });
  const spotify = new Spotify(config, ledger);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.includes('/api/token')) return new Response(JSON.stringify({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600, scope: SCOPES }), { status: 200 });
    if (url.includes('/v1/')) return new Response(JSON.stringify({ items: [], next: null }), { status: 200 });
    return realFetch(input, init);
  }) as typeof fetch;
  const server = createApp({ config, ledger, spotify, now: Date.now } as any);
  const port = await new Promise<number>((ok) => server.listen(0, '127.0.0.1', () => ok((server.address() as any).port)));
  config.port = port;
  try {
    const started = new URL(spotify.begin());
    const state = started.searchParams.get('state')!;
    const done = await new Promise<{ code: number; location: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `/spotify/callback?code=abc&state=${state}`, headers: { host: `127.0.0.1:${port}` } }, (res) => {
        res.resume();
        resolve({ code: res.statusCode!, location: String(res.headers.location ?? '') });
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(done.code, 303);
    const back = new URL(done.location);
    assert.equal(back.origin, `http://vitoz.localhost:${port}`);
    assert.equal(back.searchParams.get('spotify'), 'ok');
    assert.ok(back.searchParams.get('open'));
    assert.equal(back.searchParams.get('k'), null);
    assert.doesNotMatch(done.location, new RegExp(config.key));
    assert.equal(spotify.connected, true);
    const opened = await new Promise<{ code: number; location: string; cookie: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `${back.pathname}${back.search}`, headers: { host: `vitoz.localhost:${port}` } }, (res) => {
        res.resume();
        resolve({ code: res.statusCode!, location: String(res.headers.location ?? ''), cookie: String(res.headers['set-cookie'] ?? '') });
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(opened.code, 303);
    assert.equal(opened.location, '/?spotify=ok');
    assert.match(opened.cookie, /vitoz=/);
    const page = await new Promise<{ code: number }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/?spotify=ok', headers: { host: `vitoz.localhost:${port}`, cookie: `vitoz=${config.key}` } }, (res) => {
        res.resume();
        resolve({ code: res.statusCode! });
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(page.code, 200);
    const bare = await new Promise<{ code: number; text: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/', headers: { host: `127.0.0.1:${port}` } }, async (res) => {
        let text = '';
        for await (const c of res) text += c;
        resolve({ code: res.statusCode!, text });
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(bare.code, 401);
    assert.match(bare.text, /Start menu/);
    const again = await new Promise<{ location: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `/spotify/callback?code=abc&state=${state}`, headers: { host: `127.0.0.1:${port}` } }, (res) => {
        res.resume();
        resolve({ location: String(res.headers.location ?? '') });
      });
      req.on('error', reject);
      req.end();
    });
    assert.match(again.location, /spotify=err/);
    assert.match(again.location, /vitoz\.localhost/);
    assert.doesNotMatch(again.location, new RegExp(config.key));
  } finally {
    globalThis.fetch = realFetch;
    server.close();
    ledger.close();
  }
});

test('a way back from Spotify that nobody started opens nothing', async () => {
  process.env.VITOZ_HOME = temp();
  const ledger = new Ledger(':memory:');
  const config = testConfig({ spotifyClientId: 'abcd1234abcd1234abcd1234abcd1234', key: 'k'.repeat(32) });
  const spotify = new Spotify(config, ledger);
  const server = createApp({ config, ledger, spotify, now: Date.now } as any);
  config.port = await new Promise<number>((ok) => server.listen(0, '127.0.0.1', () => ok((server.address() as any).port)));
  const back = (q: string) => fetch(`http://127.0.0.1:${config.port}/spotify/callback?${q}`, { redirect: 'manual' }).then((r) => new URL(r.headers.get('location')!));
  try {
    for (const q of ['', 'state=made-up&code=x', 'error=access_denied']) assert.equal((await back(q)).searchParams.get('open'), null, q);
    const state = new URL(spotify.begin()).searchParams.get('state');
    const no = await back(`state=${state}&error=access_denied`);
    assert.equal(no.searchParams.get('spotify'), 'err');
    assert.ok(no.searchParams.get('open'), 'you said no to a login you started, so you come back to the page');
  } finally { server.close(); }
});
