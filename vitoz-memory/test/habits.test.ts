import test from 'node:test';
import assert from 'node:assert/strict';
import { games, habits, phrasesOf, songOf } from '../src/habits.ts';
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
