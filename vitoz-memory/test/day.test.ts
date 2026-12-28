import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { appName, isBlocked, Projects, siteOf } from '../src/classify.ts';
import { buildDay } from '../src/day.ts';
import { dayParts } from '../src/evidence.ts';
import { ingest } from '../src/ingest.ts';
import { Ledger, type State } from '../src/ledger.ts';
import { DAY, dayRange, HOUR, MIN, parseStamp, SEC } from '../src/time.ts';
import { RawDb, stamp, temp, testConfig } from './helpers.ts';

const at = (h: number, m = 0) => new Date(2026, 11, 28, h, m).getTime();
const KEY = '2026-12-28';
const near = (a: number, b: number, slack = MIN) => assert.ok(Math.abs(a - b) <= slack, `${a / MIN} min, wanted about ${b / MIN} min`);

function setup(over = {}) {
  const config = testConfig(over);
  return { config, raw: new RawDb(config.rawDir), ledger: new Ledger(':memory:') };
}
const span = (l: Ledger, start: number, end: number, state: State, detail: string | null = null) => l.addSpan({ start, end, state, detail });

test('a normal day adds up, with every missing minute explained', async () => {
  const { config, raw, ledger } = setup();
  span(ledger, at(9), at(12), 'recording');
  span(ledger, at(12), at(13), 'paused');
  span(ledger, at(13), at(15), 'recording');
  span(ledger, at(15), at(18), 'asleep');
  span(ledger, at(18), at(19), 'recording');
  raw.every(at(9), at(11), 'Code.exe', 'main.ts - my-app');
  raw.every(at(11), at(12), 'chrome.exe', 'Docs', 'https://developer.apple.com/documentation');
  raw.every(at(13), at(15), 'Notion.exe', 'Plan');
  raw.every(at(18), at(19), 'Discord.exe', 'general');
  await ingest(ledger, config, at(19));
  const d = buildDay(ledger, KEY, at(19));
  near(d.totals.active, 6 * HOUR);
  near(d.totals.apps.find((a) => a.name === 'VS Code')!.ms, 2 * HOUR);
  near(d.totals.sites.find((a) => a.name === 'developer.apple.com')!.ms, HOUR);
  const labels = d.segments.map((s) => s.label);
  assert.ok(labels.includes('Paused by you') && labels.includes('PC asleep') && labels.includes('Before Vitoz was set up'));
  for (let i = 1; i < d.segments.length; i++) assert.ok(Math.abs(d.segments[i].start - d.segments[i - 1].end) <= MIN);
  near(d.totals.active + d.totals.away + d.totals.missing, at(19) - at(0), 2 * MIN);
});

test('running it twice, or in tiny steps, gives the same day', async () => {
  const { config, raw, ledger } = setup();
  span(ledger, at(9), at(14), 'recording');
  raw.every(at(9), at(10, 20), 'Code.exe', 'a');
  raw.every(at(10, 20), at(10, 50), 'Code.exe', 'a', null, 'idle');
  raw.every(at(10, 50), at(13, 7), 'chrome.exe', 'b', 'https://github.com');
  await ingest(ledger, config, at(14));
  const once = JSON.stringify(ledger.blocks(0, Infinity));
  await ingest(ledger, config, at(14));
  assert.equal(JSON.stringify(ledger.blocks(0, Infinity)), once);
  const slow = new Ledger(':memory:');
  span(slow, at(9), at(14), 'recording');
  for (let t = at(9, 1); t <= at(14); t += MIN) await ingest(slow, config, t);
  assert.equal(JSON.stringify(slow.blocks(0, Infinity)), once);
});

test('catches up after days away, a few hours at a time', async () => {
  const { config, raw, ledger } = setup();
  for (let d = -5; d <= 0; d++) raw.every(at(10) + d * DAY, at(11) + d * DAY, 'Code.exe', 'x');
  let r = await ingest(ledger, config, at(12), 24);
  assert.ok(r.behind > 0);
  for (let i = 0; r.behind && i < 20; i++) r = await ingest(ledger, config, at(12), 24);
  assert.equal(r.behind, 0);
  near(ledger.blocks(0, Infinity).reduce((n, b) => n + b.end - b.start, 0), 6 * HOUR, 20 * MIN);
});

test('losing the raw data never erases saved time', async () => {
  const { config, raw, ledger } = setup();
  raw.every(at(10), at(10, 40), 'Code.exe', 'x');
  await ingest(ledger, config, at(10, 41));
  const saved = ledger.blocks(0, Infinity);
  raw.db.exec('DELETE FROM frames');
  raw.frame(at(9), 'Code.exe', 'old');
  await ingest(ledger, config, at(10, 42));
  assert.deepEqual(ledger.blocks(at(10), Infinity), saved);
});

test('long quiet runs are away, short ones and moving screens are not', async () => {
  const { config, raw, ledger } = setup();
  span(ledger, at(9), at(13), 'recording');
  raw.every(at(9), at(9, 30), 'Code.exe', 'x');
  raw.every(at(9, 30), at(9, 36), 'Code.exe', 'x', null, 'idle');
  raw.every(at(9, 36), at(9, 55), 'Code.exe', 'x');
  raw.every(at(9, 55), at(10, 35), 'Code.exe', 'x', null, 'idle'); // crosses the hour
  raw.every(at(10, 35), at(12), 'chrome.exe', 'Film', 'https://youtube.com/watch?v=1', 'visual_change');
  await ingest(ledger, config, at(12));
  const d = buildDay(ledger, KEY, at(12));
  near(d.totals.away, 40 * MIN);
  near(d.totals.active, 55 * MIN + 85 * MIN, 2 * MIN);
  assert.equal(d.segments.filter((s) => s.kind === 'away').length, 1);
});

test('time never runs past the moment recording stopped', async () => {
  const { config, raw, ledger } = setup();
  span(ledger, at(9), at(9, 10), 'recording');
  span(ledger, at(9, 10), at(10), 'paused');
  raw.every(at(9), at(9, 10), 'Code.exe', 'x');
  await ingest(ledger, config, at(10));
  assert.equal(ledger.blocks(0, Infinity).at(-1)!.end, at(9, 10));
});

test('two monitors do not double the time', async () => {
  const { config, raw, ledger } = setup();
  for (let t = at(9); t < at(10); t += 30 * SEC) {
    raw.frame(t, 'Code.exe', 'x');
    raw.frame(t + 40, 'Code.exe', 'x');
    raw.frame(t + 50, 'Spotify.exe', 'song', null, 'visual_change', 0);
  }
  await ingest(ledger, config, at(10, 5));
  const d = buildDay(ledger, KEY, at(10, 5));
  near(d.totals.active, HOUR, 3 * MIN);
  assert.deepEqual(d.totals.apps.map((a) => a.name), ['VS Code']);
});

test('a bank page that slips past the recorder leaves no trace', async () => {
  const { config, raw, ledger } = setup();
  span(ledger, at(9), at(10), 'recording');
  raw.every(at(9), at(9, 20), 'Code.exe', 'x');
  raw.every(at(9, 20), at(9, 40), 'chrome.exe', 'Accounts', 'https://secure.chase.com/overview');
  raw.every(at(9, 40), at(10), 'Code.exe', 'x');
  await ingest(ledger, config, at(10));
  const all = JSON.stringify(ledger.db.prepare('SELECT * FROM blocks').all());
  assert.ok(!/chase|Accounts/i.test(all));
  const d = buildDay(ledger, KEY, at(10));
  near(d.totals.active, 40 * MIN);
  assert.match(d.segments.find((s) => s.kind === 'gap' && s.label !== 'Before Vitoz was set up')!.detail!, /blocked or private/);
});

test('quick detours fold into the work around them, totals stay exact', async () => {
  const { config, raw, ledger } = setup();
  span(ledger, at(9), at(11), 'recording');
  for (let m = 0; m < 120; m += 20) {
    raw.every(at(9, m), at(9, m + 19), 'Code.exe', 'x');
    raw.every(at(9, m + 19), at(9, m + 20), 'Slack.exe', 'chat');
  }
  await ingest(ledger, config, at(11));
  const d = buildDay(ledger, KEY, at(11));
  const work = d.segments.filter((s) => s.kind === 'active');
  assert.equal(work.length, 1);
  assert.equal(work[0].label, 'VS Code');
  near(d.totals.apps.find((a) => a.name === 'Slack')!.ms, 6 * MIN);
});

test('speech is counted once per side', async () => {
  const { config, raw, ledger } = setup();
  raw.every(at(9), at(10), 'Zoom.exe', 'Call');
  for (let m = 0; m < 30; m++) {
    raw.speech(at(9, m), true, 0, 20);
    raw.speech(at(9, m), true, 5, 20); // the same words heard twice
    raw.speech(at(9, m), false, 20, 50);
  }
  await ingest(ledger, config, at(10));
  const d = buildDay(ledger, KEY, at(10));
  near(d.totals.mic, 10 * MIN);
  near(d.totals.pc, 15 * MIN);
});

test('window titles leave after a week, time stays', async () => {
  const { config, raw, ledger } = setup();
  raw.every(at(9), at(10), 'Code.exe', 'secret title');
  await ingest(ledger, config, at(10));
  assert.equal(ledger.blocks(0, Infinity)[0].title, 'secret title');
  await ingest(ledger, config, at(10) + 8 * DAY, 500);
  const [b] = ledger.blocks(0, Infinity);
  assert.equal(b.title, null);
  assert.equal(b.app, 'VS Code');
});

test('days with a clock change keep their real length', () => {
  const length = (k: string) => { const [a, b] = dayRange(k); return (b - a) / HOUR; };
  if (process.env.TZ === 'America/New_York') {
    assert.equal(length('2026-11-01'), 25);
    assert.equal(length('2027-03-14'), 23);
  }
  assert.equal(length(KEY), 24);
  assert.throws(() => dayRange('2026-02-31'));
  assert.throws(() => dayRange('../etc'));
});

test('reads both timestamp styles', () => {
  assert.equal(parseStamp(stamp(at(9))), at(9));
  assert.equal(parseStamp('2026-12-28 14:00:00'), Date.UTC(2026, 11, 28, 14));
  assert.equal(parseStamp('2026-12-28T14:00:00.123456789Z'), Date.UTC(2026, 11, 28, 14, 0, 0, 123));
});

test('names, sites and the block list', () => {
  assert.equal(appName('Code.exe'), 'VS Code');
  assert.equal(appName('weirdtool.exe'), 'Weirdtool');
  assert.equal(appName(null), 'Unknown app');
  assert.equal(siteOf('https://www.github.com/a/b?x=1'), 'github.com');
  assert.equal(siteOf('github.com/a'), 'github.com');
  assert.equal(siteOf('http://localhost:8081/'), 'localhost:8081');
  assert.equal(siteOf('localhost:8081/home'), 'localhost:8081');
  assert.equal(siteOf('chrome://settings'), null);
  const c = testConfig();
  assert.ok(isBlocked(c, 'Chrome', '', 'secure.chase.com'));
  assert.ok(!isBlocked(c, 'Chrome', '', 'purchase.com'));
  assert.ok(!isBlocked(c, 'Chrome', 'Purchase order', 'shop.com'));
  assert.ok(isBlocked(c, 'Chrome', 'New tab (Incognito)', null));
  assert.ok(isBlocked({ blockedSites: [], blockedWindows: ['chrome::payroll'] }, 'chrome.exe', 'Payroll June', null));
  assert.ok(!isBlocked({ blockedSites: [], blockedWindows: ['chrome::payroll'] }, 'excel.exe', 'Payroll June', null));
});

test('projects come from folders, repos and your own words', () => {
  const root = temp();
  for (const n of ['my-app', 'notes', 'beam', 'node_modules']) mkdirSync(join(root, n));
  const p = new Projects([{ name: 'Beam', words: ['beam', 'airplay'] }], [root]);
  const see = (over: any) => p.find({ app: 'Chrome', title: '', url: null, path: null, ...over });
  assert.equal(see({ app: 'VS Code', title: 'index.ts - my-app - Visual Studio Code' }), 'my-app');
  assert.equal(see({ app: 'VS Code', title: 'todo.md - notes' }), 'notes');
  assert.equal(see({ title: 'Release notes for iOS' }), null);
  assert.equal(see({ title: 'AirPlay protocol' }), 'Beam');
  assert.equal(see({ app: 'VS Code', title: 'x', path: join(root, 'beam', 'src', 'a.ts') }), 'Beam');
  assert.equal(see({ url: 'https://github.com/someone/my-app/pull/3' }), 'my-app');
  assert.equal(see({ url: 'https://github.com/other/unrelated' }), null);
  assert.equal(see({ title: 'moonbeams' }), null);
});

test('a real sized picture fingerprint does not stop the day from opening', async () => {
  const c = testConfig();
  const raw = new RawDb(c.rawDir);
  const at = new Date(2026, 2, 3, 9).getTime();
  raw.frame(at, 'WINWORD.EXE', 'Essay.docx');
  raw.frame(at + 30_000, 'WINWORD.EXE', 'Essay.docx');
  raw.db.exec('UPDATE frames SET content_hash = 5920798365917708881');
  raw.db.close();
  assert.ok((await dayParts(c, at - 3_600_000, at + 3_600_000)).length);
});
