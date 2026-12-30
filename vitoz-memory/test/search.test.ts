// Looking things up: the right day, the right notes, and nothing private through the door for other tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ledger } from '../src/ledger.ts';
import { answer } from '../src/mcp.ts';
import type { Draft, Kind } from '../src/notes.ts';
import { daysIn, search, stem } from '../src/search.ts';
import { dayRange, HOUR, MIN } from '../src/time.ts';
import { temp } from './helpers.ts';

const now = new Date(2026, 10, 12, 15).getTime(); // a Thursday
const on = (q: string) => { const d = daysIn(q, now); return [d.from, d.to]; };

test('finds the days in a question', () => {
  assert.deepEqual(on('What did I work on Tuesday?'), ['2026-11-10', '2026-11-10']);
  assert.deepEqual(on('and last Thursday'), ['2026-11-05', '2026-11-05'], 'never today');
  assert.deepEqual(on("yesterday's meeting"), ['2026-11-11', '2026-11-11']);
  assert.deepEqual(on('this week'), ['2026-11-09', '2026-11-12']);
  assert.deepEqual(on('music last week'), ['2026-11-02', '2026-11-08']);
  assert.deepEqual(on('last month'), ['2026-10-01', '2026-10-31']);
  assert.deepEqual(on('this month'), ['2026-11-01', '2026-11-12']);
  assert.deepEqual(on('past 3 days'), ['2026-11-10', '2026-11-12']);
  assert.deepEqual(on('on Nov 3rd'), ['2026-11-03', '2026-11-03']);
  assert.deepEqual(on('the 3rd of September'), ['2026-09-03', '2026-09-03']);
  assert.deepEqual(on('December 25'), ['2025-12-25', '2025-12-25'], 'a memory looks back');
  assert.deepEqual(on('2026-11-01 to 2026-11-04'), ['2026-11-01', '2026-11-04']);
  for (const q of ['may I use the car', 'the 41 boats', 'Feb 31', '2026-13-40', 'who is Petra']) assert.deepEqual(on(q), [null, null], q);
  assert.equal(daysIn('dentist last week please', now).rest.replace(/ +/g, ' '), 'dentist please');
  for (const [a, b] of [['planning', 'planned'], ['calls', 'call'], ['sing', 'sing'], ['boxes', 'box']]) assert.equal(stem(a), stem(b));
});

const at = (day: string, h: number) => dayRange(day)[0] + h * HOUR;
function fill(l: Ledger) {
  const note = (day: string, h: number, text: string, kind: Kind, over: object = {}, parts: object = {}): Draft => ({ group: 'projects', kind, text, ms: 1, parts: { topic: 'work', stand: 'done', who: [], where: null, things: [], when: null, date: null, ...parts } as Draft['parts'],
    proofs: [{ start: at(day, h), end: at(day, h) + MIN, source: 'screen', app: 'Mail', site: null, project: null, quote: 'marzipan words on the screen', ...over }] });
  const save = (day: string, ...d: Draft[]) => l.saveNotes({ day, whole: true, upto: 1, model: 'm', made: 1, missed: 0 }, d);
  save('2026-11-03', note('2026-11-03', 9, 'Booked the dentist for Friday.', 'once', {}, { topic: 'health' }), note('2026-11-03', 10, 'Planned a boat trip with Petra.', 'once', { source: 'mic', app: null }, { who: ['Petra'] }));
  save('2026-11-10', note('2026-11-10', 11, 'Fixed the menu in Orchard.', 'ongoing', { app: 'Terminal', project: 'Orchard' }), note('2026-11-10', 9, 'Ordered green paint.', 'once', { site: 'shop.example' }), note('2026-11-10', 12, 'Merged the wrong thing.', 'once'));
  save('2026-11-11', note('2026-11-11', 9, 'Prefers tea over coffee.', 'about'));
  l.review(l.notes('2026-11-10').find((n) => n.text.startsWith('Merged'))!.id, 'reject');
  l.review(l.notes('2026-11-10').find((n) => n.text.startsWith('Ordered'))!.id, 'keep');
  const block = (day: string, h: number, min: number, project: string | null, app: string, site: string | null = null) => ({ start: at(day, h), end: at(day, h) + min * MIN, kind: 'active' as const, app, site, project, title: 'marzipan title' });
  l.replaceHour(at('2026-11-10', 9), [block('2026-11-10', 9, 50, 'Orchard', 'VS Code')], []);
  l.replaceHour(at('2026-11-10', 10), [block('2026-11-10', 10, 20, null, 'Chrome', 'news.example')], []);
  l.replaceHour(at('2026-11-11', 9), [block('2026-11-11', 9, 30, 'Orchard', 'VS Code')], []);
  l.play({ song: 'Slow Rain', artist: 'The Paper Owls', app: 'Player' }, at('2026-11-10', 20), MIN);
  l.play({ song: 'Harbor Light', artist: 'Mina Vale', app: 'Player' }, at('2026-11-11', 20), MIN);
}

test('answers from what was kept, and says how sure it is', () => {
  const l = new Ledger(':memory:');
  fill(l);
  const tuesday = search(l, 'What did I work on Tuesday?', now);
  assert.deepEqual(tuesday.notes.map((n) => [n.text, n.basis]), [['Ordered green paint.', 'yours'], ['Fixed the menu in Orchard.', 'read']], 'in order, without the one marked wrong');
  assert.deepEqual(tuesday.time.map((t) => [t.name, t.ms / MIN]), [['Orchard', 50], ['news.example', 20]]);
  assert.equal(tuesday.active, 70 * MIN);
  const long = search(l, 'how long did I spend on orchard this week', now);
  assert.deepEqual(long.time.map((t) => [t.name, t.ms / MIN, t.days, t.last]), [['Orchard', 80, 2, '2026-11-11']]);
  assert.deepEqual(search(l, 'How long on each project this week?', now).time.map((t) => t.name), ['Orchard', 'news.example']);
  assert.deepEqual(search(l, 'when is my dentist', now).notes.map((n) => n.text), ['Booked the dentist for Friday.']);
  assert.deepEqual(search(l, 'plans with petra', now).notes.map((n) => [n.text, n.basis]), [['Planned a boat trip with Petra.', 'heard']]);
  assert.deepEqual(search(l, 'what music last Tuesday', now).songs.map((s) => s.song), ['Slow Rain']);
  assert.deepEqual(search(l, 'mina vale', now).songs.map((s) => s.song), ['Harbor Light']);
  const none = search(l, 'submarine', now);
  assert.deepEqual([none.notes, none.time, none.songs], [[], [], []]);
  assert.doesNotThrow(() => search(l, '%_\'"*(', now));
  l.close();
});

test('other tools get notes and times, never quotes or titles, and only while it is on', () => {
  const l = new Ledger(':memory:');
  fill(l);
  l.close = () => {};
  let on = true;
  const seen: string[] = [];
  const d = { ledger: () => l, on: () => on, now: () => now, log: (s: string) => { seen.push(s); } };
  const ask = (name: string, args: object = {}) => (answer(d, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as any);
  const text = (name: string, args: object = {}) => ask(name, args).result.content[0].text as string;
  const tuesday = text('search_memory', { question: 'What did I work on Tuesday?' });
  assert.match(tuesday, /Tuesday, November 10, 2026/);
  assert.match(tuesday, /Ordered green paint\. \[confirmed by the user; 9:00 AM, shop\.example\]/);
  assert.match(tuesday, /Fixed the menu in Orchard\. \[guessed by an AI/);
  const all = [tuesday, text('get_day', { day: 'yesterday' }), text('about_user'), text('search_memory', { question: 'marzipan' })].join('\n');
  assert.ok(!/marzipan (words|title)/.test(all));
  assert.ok(!all.includes('Merged the wrong thing'));
  assert.match(all, /not recorded/);
  assert.match(all, /Prefers tea/);
  assert.ok(ask('get_day', { day: 'whenever' }).result.isError);
  assert.ok(ask('search_memory', { question: 'x', from: '2026-99-99' }).result.isError);
  assert.ok(ask('search_memory', {}).result.isError);
  assert.equal(ask('delete_everything').error.code, -32602);
  assert.ok(!seen.join(' ').includes('Tuesday'), 'the question stays out of the log');
  on = false;
  assert.match(text('search_memory', { question: 'Tuesday' }), /off/);
  assert.equal(answer(d, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((answer(d, { jsonrpc: '2.0', id: 1, method: 'nope' }) as any).error.code, -32601);
  assert.equal((answer(d, [] as any) as any).error.code, -32600);
});

test('works as a real program, beside the app, and changes nothing', async () => {
  const home = temp();
  const l = new Ledger(join(home, 'vitoz.sqlite'));
  fill(l);
  writeFileSync(join(home, 'config.json'), JSON.stringify({ tools: true }));
  const child = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '..', 'src', 'main.ts'), 'mcp'], { env: { ...process.env, VITOZ_HOME: home }, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  const send = (m: object | string) => child.stdin.write(`${typeof m === 'string' ? m : JSON.stringify(m)}\n`);
  send({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  send('not json');
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_memory', arguments: { question: 'dentist' } } });
  child.stdin.end();
  assert.equal(await new Promise((r) => child.on('exit', r)), 0);
  const got = out.trim().split('\n').map((x) => JSON.parse(x));
  assert.equal(got.length, 4, 'every line is an answer, and nothing else is printed');
  assert.equal(got[0].result.protocolVersion, '2025-06-18');
  assert.ok(got[1].result.tools.every((t: any) => t.annotations.readOnlyHint));
  assert.equal(got[2].error.code, -32700);
  assert.match(got[3].result.content[0].text, /Booked the dentist/);
  assert.throws(() => new Ledger(join(home, 'vitoz.sqlite'), true).set('a', 'b'), /readonly/i);
  l.close();
});

test('understands the usual ways to name a time', () => {
  const cases: [string, string, string][] = [
    ['2 days ago', '2026-11-10', '2026-11-10'], ['a week ago', '2026-11-02', '2026-11-08'], ['two months ago', '2026-09-01', '2026-09-30'],
    ['last two weeks', '2026-10-30', '2026-11-12'], ['past week', '2026-11-06', '2026-11-12'], ['the past 3 days', '2026-11-10', '2026-11-12'],
    ['last weekend', '2026-11-07', '2026-11-08'], ['this weekend', '2026-11-07', '2026-11-08'], ['this year', '2026-01-01', '2026-11-12'],
    ['in November', '2026-11-01', '2026-11-12'], ['in December', '2025-12-01', '2025-12-31'], ['in May', '2026-05-01', '2026-05-31'], ['October 2025', '2025-10-01', '2025-10-31'],
    ['on 11/10', '2026-11-10', '2026-11-10'], ['11/10/25', '2025-11-10', '2025-11-10'], ['the day before yesterday', '2026-11-10', '2026-11-10'],
    ['from Nov 9 to Nov 11', '2026-11-09', '2026-11-11'], ['between Monday and Wednesday', '2026-11-09', '2026-11-11'], ['Monday and Tuesday', '2026-11-09', '2026-11-10'],
    ['from Friday to Tuesday', '2026-11-06', '2026-11-10'], ['from Thursday to Monday', '2026-11-05', '2026-11-09'], ['since Monday', '2026-11-09', '2026-11-12'], ['since October', '2026-10-01', '2026-11-12'],
  ];
  for (const [q, from, to] of cases) assert.deepEqual([...on(`what did I do ${q}`), daysIn(q, now).rest], [from, to, ''], q);
  const sunday = new Date(2026, 10, 15, 15).getTime();
  assert.deepEqual([daysIn('this weekend', sunday), daysIn('last weekend', sunday)].map((d) => [d.from, d.to]), [['2026-11-14', '2026-11-15'], ['2026-11-07', '2026-11-08']]);
  for (const q of ['next week', '13/45', 'some weeks ago']) assert.ok(daysIn(q, now).lost, q);
  for (const q of ['who is Petra', 'which day was the dentist', 'may I march']) assert.ok(!daysIn(q, now).lost, q);
});

test('hours, plays and accents do not hide an answer', () => {
  const l = new Ledger(':memory:');
  fill(l);
  assert.equal(search(l, 'How many hours did I work this week?', now).active, 100 * MIN);
  assert.equal(search(l, 'How many hours on Orchard this week?', now).time[0].name, 'Orchard');
  l.play({ song: 'Café Rosé', artist: 'Beyoncé', app: 'Player' }, at('2026-11-11', 21), MIN);
  for (const q of ['songs by Beyoncé', 'songs by Beyonce', 'cafe rosé']) assert.equal(search(l, q, now).songs.length, 1, q);
  const d = { ledger: () => { const x = new Ledger(':memory:'); fill(x); return x; }, on: () => true, now: () => now, log: () => {} };
  const ask = (question: string) => (answer(d, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_memory', arguments: { question } } }) as any).result.content[0].text;
  assert.match(ask('marzipan'), /Nothing found/, 'a tool can not test which words are in a quote');
  assert.equal(search(l, 'marzipan', now).notes.length > 0, true, 'your own page can');
  assert.match(ask('dentist some weeks ago'), /could not be read/);
  l.close();
});
