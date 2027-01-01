import test from 'node:test';
import assert from 'node:assert/strict';
import { about, games, habits, hourAverage, phrasesOf, songOf, spreadHours } from '../src/habits.ts';
import { Ledger } from '../src/ledger.ts';
import { EVERY, NowPlaying, readLine } from '../src/nowplaying.ts';
import { kindOf } from '../src/notes.ts';
import { makeDay, testConfig } from './helpers.ts';
import { dayRange } from '../src/time.ts';

test('finds the song in the title of a music player, and nowhere else', () => {
  const t: [string, string, string | null, string | null][] = [
    ['Spotify', 'The Paper Owls - Slow Rain', null, 'The Paper Owls - Slow Rain'],
    ['Spotify', 'Spotify Premium', null, null],
    ['Chrome', 'Slow Rain - YouTube Music - Google Chrome', 'music.youtube.com', 'Slow Rain'],
    ['Chrome', 'YouTube Music', 'music.youtube.com', null],
    ['Edge', 'Slow Rain - song and lyrics by The Paper Owls | Spotify', 'open.spotify.com', 'The Paper Owls - Slow Rain'],
    ['Chrome', 'Stream Slow Rain by The Paper Owls | Listen online for free on SoundCloud', 'soundcloud.com', 'Slow Rain by The Paper Owls'],
    ['YouTube Music', 'Slow Rain | YouTube Music', null, 'Slow Rain'],
    ['Chrome', 'How to fix a bike - YouTube', 'youtube.com', null],
    ['VS Code', 'a.ts - orchard', null, null],
  ];
  for (const [app, title, site, song] of t) assert.equal(songOf(app, title, site), song, title);
});

test('counts music with its times, talk without the speakers, typing and time in apps', async () => {
  const key = '2026-11-10';
  const c = testConfig();
  const raw = makeDay(c.rawDir, key, (see, say) => {
    see(9, 0, 4, 'Spotify.exe', 'The Paper Owls - Slow Rain', null, 'x');
    see(9, 4, 3, 'Spotify.exe', 'The Paper Owls - Tin Roof', null, 'x');
    see(13, 0, 4, 'Spotify.exe', 'The Paper Owls - Slow Rain', null, 'x');
    see(14, 0, 30, 'freighter.exe', 'Star Freighter', null, 'x');
    see(15, 0, 5, 'chrome.exe', 'Bank of America - Slow Rain', null, 'x');
    say(10, 0, 'me', 'to be fair that is a good plan', 'to be fair I like it', 'well to be fair he is right');
    say(11, 0, 'both', 'Tomorrow we sail to the island and sleep in the old lighthouse.');
  });
  raw.db.exec("UPDATE frames SET capture_trigger='typing_pause' WHERE app_name='chrome.exe' OR (app_name='freighter.exe' AND id % 2)");
  raw.db.close();
  const h = habits(c, ...dayRange(key))!;
  assert.deepEqual(h.plays.map((p) => [p.song, new Date(p.start).getHours()]), [['The Paper Owls - Slow Rain', 9], ['The Paper Owls - Tin Roof', 9], ['The Paper Owls - Slow Rain', 13]]);
  assert.ok(h.plays[0].end - h.plays[0].start >= 3 * 60_000);
  assert.equal(h.apps[0].name, 'Freighter');
  assert.equal(h.talk.words, 21);
  assert.equal(h.talk.phrases[0].text, 'to be fair');
  assert.ok(h.typing.count > 10 && h.typing.apps.every((a) => a.name === 'Freighter'));
  const model = { ask: async () => ({ games: [1, 1, 99] }) } as any;
  assert.deepEqual((await games(model, h.apps, h.titles)).map((g) => g.name), ['Freighter']);
});

test('kinds stay apart', () => {
  const d = (text: string, kind?: any, group: any = 'life', project: string | null = null) => kindOf({ text, kind, group, proofs: [{ project }] });
  assert.equal(d('Ordered soup.', 'once'), 'once');
  assert.equal(d('Likes loud music.', 'about'), 'about');
  assert.equal(d('Your agents merged the menu.', 'once', 'projects'), 'ongoing');
  assert.equal(d('Committed a fix.', 'once', 'projects', 'Orchard'), 'ongoing');
  assert.equal(d('Drew a logo.', undefined, 'projects'), 'ongoing');
  assert.deepEqual(phrasesOf(['one two', 'three four']), []);
});

test('keeps songs from Windows with their times, and leaves videos and private windows out', () => {
  const ledger = new Ledger(':memory:');
  const c = testConfig();
  let on = true;
  const n = new NowPlaying(c, ledger, () => on);
  const song = { app: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', title: 'Slow Rain', artist: 'The Paper Owls', type: 'Music' };
  const t = new Date(2026, 10, 10, 9).getTime();
  for (let i = 0; i < 8; i++) n.take([song, { app: 'Chrome.exe', title: 'How to fix a bike', artist: 'Bike Time', type: 'Video' }], t + i * EVERY);
  n.take([{ ...song, title: 'Tin Roof' }], t + 9 * EVERY);
  n.take([song], t + 60 * EVERY);
  n.take([{ ...song, title: 'Bank of America' }], t + 61 * EVERY);
  on = false;
  n.take([{ ...song, title: 'While paused' }], t + 62 * EVERY);
  const got = ledger.plays(t - 1, t + 100 * EVERY);
  assert.deepEqual(got.map((p) => p.song), ['Slow Rain', 'Tin Roof', 'Slow Rain']);
  assert.equal(got[0].app, 'Spotify');
  assert.equal(got[0].end - got[0].start, 7 * EVERY);
  assert.equal(readLine('[{"app":"a","title":"x","artist":"y","type":"Music"},{"title":""}]')?.[0].title, 'x');
  assert.equal(readLine('not json'), null);
  const a = about([], got);
  assert.equal(a.music.songs[0].name, 'Slow Rain by The Paper Owls');
  assert.equal(a.music.songs[0].plays, 2);
  assert.equal(a.music.artists[0].name, 'The Paper Owls');
  ledger.close();
});

test('hour charts split a listen across the hours it covers, then average by day', () => {
  const hours = Array(24).fill(0);
  const start = new Date(2026, 10, 10, 1, 0).getTime();
  spreadHours(hours, start, start + 97 * 60_000, 97 * 60_000);
  assert.equal(hours[1], 60 * 60_000);
  assert.equal(hours[2], 37 * 60_000);
  assert.equal(hours[0], 0);

  const a = about([], [{ start, end: start + 97 * 60_000, song: 'Night Bus', artist: 'Paper Owls', ms_played: 97 * 60_000 }]);
  assert.equal(a.music.hours[1], 60 * 60_000);
  assert.equal(a.music.hours[2], 37 * 60_000);

  const week = hourAverage(a.music.hours, 7);
  assert.ok(week[1] <= 60 * 60_000);
  assert.equal(Math.round(week[1] / 60_000), Math.round(60 / 7));
  assert.equal(Math.round(week[2] / 60_000), Math.round(37 / 7));

  const talk = Array(24).fill(0);
  talk[9] = 140;
  assert.equal(hourAverage(talk, 7)[9], 20);
  const typing = Array(24).fill(0);
  typing[21] = 21;
  assert.equal(hourAverage(typing, 7)[21], 3);
});

test('habits of many days add up, and old notes get a kind', () => {
  const ledger = new Ledger(':memory:');
  const hours = (h: number, n: number) => Array.from({ length: 24 }, (_, i) => (i === h ? n : 0));
  for (const day of ['2026-11-10', '2026-11-11']) ledger.saveHabits(day, { day, words: 100, ms: 60_000, talk: hours(9, 100), phrases: [{ text: 'to be fair', count: 3 }], typing: hours(20, 5),
    songs: [{ song: 'The Paper Owls - Slow Rain', where: 'Spotify', start: 0, end: 1000 }] });
  const a = about(ledger.habits('2026-11-01', '2026-11-30'), [], ['2026-11-10', '2026-11-11'].map((day) => ({ day, name: 'Freighter', start: 0, end: 60_000 })));
  assert.deepEqual([a.days, a.games[0].days, a.talk.pace, a.talk.hours[9], a.typing.hours[20], a.talk.phrases[0].count], [2, 2, 100, 200, 10, 6]);
  assert.equal(a.music.artists[0].name, 'The Paper Owls');
  const proofs = [{ start: 1, end: 2, source: 'screen' as const, app: 'VS Code', site: null, project: 'Orchard', quote: 'x' }];
  ledger.saveNotes({ day: '2026-11-10', whole: true, upto: 2, model: 'm', made: 1, missed: 0 }, [{ group: 'projects', text: 'Fixed the menu.', ms: 1, proofs, kind: 'once' }, { group: 'life', text: 'Ordered soup.', ms: 1, proofs: [], kind: 'once' }]);
  assert.deepEqual(ledger.notes('2026-11-10').map((n) => n.kind), ['ongoing', 'once']);
  assert.deepEqual(ledger.recent('ongoing', '2026-11-01').map((n) => [n.text, n.project]), [['Fixed the menu.', 'Orchard']]);
  ledger.db.exec("UPDATE notes SET kind=''");
  assert.deepEqual(ledger.notes('2026-11-10').map((n) => n.kind), ['ongoing', 'once']);
  ledger.close();
});
