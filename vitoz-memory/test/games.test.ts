// Games are found by what is installed. The games here are made up.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { appName, siteOf, useGames } from '../src/classify.ts';
import { countDays } from '../src/count.ts';
import { buildDay } from '../src/day.ts';
import { applyGames, epicGames, gameNames, lookForGames, maybeGames, played, programsIn, sayGame, steamGames, xboxGames } from '../src/games.ts';
import { about, withGames } from '../src/habits.ts';
import { ingest } from '../src/ingest.ts';
import { type Block, Ledger } from '../src/ledger.ts';
import { DAY, dayKey, dayRange, HOUR, MIN } from '../src/time.ts';
import { makeDay, temp, testConfig } from './helpers.ts';

after(() => useGames(() => null));
const put = (path: string, text = '') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const acf = (id: number, name: string, dir: string, build = '7') => `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n\t"installdir"\t\t"${dir}"\n\t"buildid"\t\t"${build}"\n}\n`;
const block = (start: number, minutes: number, app: string, title: string | null = null): Block => ({ start, end: start + minutes * MIN, kind: 'active', app, site: null, project: null, title });

function shelf() {
  const [steam, second, epic, xbox] = [temp(), temp(), temp(), temp()];
  put(join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"\n{\n "0" { "path" "${steam.replace(/\\/g, '\\\\')}" }\n "1" { "path" "${second.replace(/\\/g, '\\\\')}" }\n}`);
  put(join(steam, 'steamapps', 'appmanifest_10.acf'), acf(10, 'STAR FREIGHTER™', 'STAR FREIGHTER'));
  put(join(steam, 'steamapps', 'appmanifest_228980.acf'), acf(228980, 'Steamworks Common Redistributables', 'Steamworks Shared'));
  put(join(steam, 'steamapps', 'appmanifest_12.acf'), acf(12, 'Bad', '../../outside'));
  put(join(second, 'steamapps', 'appmanifest_11.acf'), acf(11, 'Tiny Harbor', 'Tiny Harbor'));
  const at = join(steam, 'steamapps', 'common', 'STAR FREIGHTER');
  for (const f of ['Voyager/Binaries/Win64/Voyager-d.exe', 'Voyager/Binaries/Win64/Voyager.exe', 'start_protected_game.exe', 'EasyAntiCheat/Tool.exe', 'CrashReportClient.exe', 'unins000.exe', 'Tools/python.exe', 'Voyager/Content/deep.exe']) put(join(at, f));
  put(join(second, 'steamapps', 'common', 'Tiny Harbor', 'game.exe'));
  put(join(epic, 'a.item'), JSON.stringify({ AppName: 'x1', DisplayName: 'Moss Runner', InstallLocation: join(xbox, 'epicdir'), AppCategories: ['public', 'games', 'applications'], AppVersionString: '1' }));
  put(join(epic, 'b.item'), JSON.stringify({ AppName: 'x2', DisplayName: 'Some Engine', InstallLocation: xbox, AppCategories: ['engines'] }));
  put(join(epic, 'c.item'), '{ half');
  put(join(xbox, 'epicdir', 'MossRunner.exe'));
  put(join(xbox, 'Paper Kites', 'Content', 'Kites.exe'));
  return { steam, second, all: { ...steamGames(steam), ...epicGames(epic), ...xboxGames(xbox) }, at };
}

test('reads what Steam, Epic and Xbox installed, and leaves tools and helpers out', async () => {
  const s = shelf();
  assert.deepEqual(Object.values(s.all).map((g) => g.title).sort(), ['Moss Runner', 'Paper Kites', 'STAR FREIGHTER', 'Tiny Harbor']);
  assert.deepEqual((await programsIn(s.at)).sort(), ['start_protected_game', 'voyager', 'voyager-d']);
  assert.deepEqual(await programsIn(join(s.at, 'gone')), []);
});

test('a game gets its own name, in days already saved too, and with no AI', async () => {
  const s = shelf();
  const l = new Ledger(':memory:');
  const t = new Date(2026, 9, 3, 20).getTime();
  l.replaceHour(t, [block(t, 40, 'Voyager-d'), block(t + 40 * MIN, 5, 'Game', 'Tiny Harbor'), block(t + 45 * MIN, 5, 'Game', 'Chess club'), block(t + 50 * MIN, 5, 'Notes')], []);
  assert.equal(await lookForGames(l, s.all), 4);
  assert.equal(await lookForGames(l, s.all), 0, 'nothing new, nothing opened again');
  assert.deepEqual(l.blocks(0, Infinity).map((b) => b.app), ['STAR FREIGHTER', 'Tiny Harbor', 'Game', 'Notes']);
  assert.equal(appName('Voyager-d.exe', 'STAR FREIGHTER  '), 'STAR FREIGHTER');
  assert.equal(appName('Code.exe', 'STAR FREIGHTER'), 'VS Code');
  assert.equal(appName('javaw.exe', 'Minecraft 1.21'), 'Minecraft');
  assert.equal(appName('Discovery-d', 'x'), 'THE FINALS', 'known with nothing installed');
  const day = buildDay(l, dayKey(t), t + DAY);
  assert.deepEqual(day.totals.games, [{ name: 'STAR FREIGHTER', ms: 40 * MIN }, { name: 'Tiny Harbor', ms: 5 * MIN }]);
  const a = about([], [], played(l, 0, Infinity));
  assert.deepEqual(a.games.map((g) => [g.name, g.ms, g.days]), [['STAR FREIGHTER', 40 * MIN, 1], ['Tiny Harbor', 5 * MIN, 1]]);
  // A game that is gone keeps its name, and a new version may use another program.
  put(join(s.at, 'Voyager/Binaries/Win64/Voyager2.exe'));
  assert.equal(await lookForGames(l, { 'steam 10': { ...s.all['steam 10'], build: '8' } }), 1);
  assert.equal(appName('Voyager-d', ''), 'STAR FREIGHTER');
  assert.equal(appName('Voyager2', ''), 'STAR FREIGHTER');
  l.close();
});

test('your word on what is a game wins, and can be taken back', () => {
  const l = new Ledger(':memory:');
  const t = new Date(2026, 9, 3, 20).getTime();
  l.replaceHour(t, [block(t, 20, 'Knitter'), block(t + 20 * MIN, 20, 'THE FINALS'), block(t + 40 * MIN, 10, 'Chrome')], []);
  assert.deepEqual(maybeGames(l, 0, Infinity), ['Knitter']);
  sayGame(l, 'Knitter', true);
  sayGame(l, 'THE FINALS', false);
  assert.deepEqual(played(l, 0, Infinity).map((p) => p.name), ['Knitter']);
  assert.equal(sayGame(l, 'THE FINALS', null), false, 'an undo needs to know');
  assert.ok(gameNames(l).has('THE FINALS'));
  applyGames(l);
  l.close();
});

test('talk, typing and songs are counted with AI notes off, and a day half deleted is not counted again', async () => {
  const key = '2026-11-10';
  const c = testConfig();
  assert.equal(c.notes.on, false);
  const raw = makeDay(c.rawDir, key, (see, say) => {
    see(9, 0, 4, 'Spotify.exe', 'The Paper Owls - Slow Rain', null, 'x');
    say(10, 0, 'me', 'to be fair that is a good plan', 'to be fair I like it', 'well to be fair he is right');
  });
  const l = new Ledger(':memory:');
  const [from, to] = dayRange(key);
  assert.equal(await countDays(l, c, from + 12 * HOUR), 1);
  assert.equal(l.habits(key, key)[0].whole, false);
  await countDays(l, c, to + 3 * HOUR);
  const h = l.habits(key, key)[0];
  assert.deepEqual([h.whole, h.words, h.songs.length, h.phrases[0].text], [true, 21, 1, 'to be fair']);
  l.saveHabits(key, { ...h, whole: false });
  raw.db.exec("DELETE FROM frames WHERE id < 4; DELETE FROM audio_transcriptions");
  await countDays(l, c, from + 7.5 * DAY);
  assert.equal(l.habits(key, key)[0].words, 21);
  await ingest(l, c, from + 12 * HOUR);
  raw.db.close();
  l.close();
});

test('notes know the installed games, and only ask the AI about the rest', async () => {
  const key = '2026-11-10';
  const c = testConfig();
  makeDay(c.rawDir, key, (see) => { see(14, 0, 30, 'freighter.exe', 'Star Freighter', null, 'x'); see(15, 0, 20, 'kites.exe', 'Kites', null, 'x'); see(16, 0, 20, 'knitter.exe', 'Knitter', null, 'x'); }).db.close();
  const asked: string[] = [];
  const model = { ask: async (q: any) => { asked.push(q.prompt); return { games: [1] }; } } as any;
  const { played: got } = await withGames(model, c, ...dayRange(key), [], new Set(['Freighter']), new Set(['Knitter']));
  assert.deepEqual(got.map((g) => g.name), ['Freighter', 'Kites']);
  assert.equal(asked.length, 1);
  assert.ok(!/Freighter|Knitter/.test(asked[0]));
});

test('pages inside an app are not sites you visit', () => {
  assert.equal(siteOf('https://steamloopback.host/index.html'), null);
  assert.equal(siteOf('https://xpui.app.spotify.com/'), null);
  assert.equal(siteOf('https://open.spotify.com/'), 'open.spotify.com');
});
