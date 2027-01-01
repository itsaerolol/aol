import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayParts, type Item, markGames, scrub, show } from '../src/evidence.ts';
import { ingest } from '../src/ingest.ts';
import { Ledger } from '../src/ledger.ts';
import { isAgent } from '../src/classify.ts';
import { accept, agentOrder, alike, choose, type Draft, invented, MAY_OR_MUST, readPart, vague } from '../src/notes.ts';
import { type Model, abilities, ollama as address, onCard, NotReady, openModel, place, pull, readJson, wake } from '../src/ollama.ts';
import { DAY, dayKey, dayRange, HOUR, MIN } from '../src/time.ts';
import { sense } from '../src/senses.ts';
import { Writer } from '../src/writer.ts';
import { DAY_KEY, DAYS, grade, madeUpDay } from './made-up-day.ts';
import { HELD_OUT } from './held-out-day.ts';
import { judge, load, THINGS } from './made-up-media.ts';
import { byRecord, fakeOllama, honest, kind, type Reply } from './fake-ollama.ts';
import { RawDb, stamp, temp, testConfig } from './helpers.ts';

let reply: Reply = honest;
const ollama = await fakeOllama((s, p) => reply(s, p));
process.env.VITOZ_OLLAMA = ollama.url;
after(() => ollama.close());
const model = () => openModel('qwen3.5:9b', 'gpu', new AbortController().signal);

const [from, to] = dayRange(DAY_KEY);
const config = testConfig({ projects: [{ name: 'Orchard', words: ['orchard'] }] });
madeUpDay(config.rawDir).db.close();
const item = (text: string, over: Partial<Item> = {}): Item =>
  ({ start: from + HOUR, end: from + HOUR + MIN, ms: MIN, source: 'screen', app: 'Mail', site: null, project: null, title: null, text, ...over });
const said = (note: string, quote: string, record = 1, group = 'life') => ({ notes: [{ record, quote, note, group }] });

test('the day is read in order, whole, with no menus and no repeats', async () => {
  const parts = await dayParts(config, from, to);
  const items = parts.flatMap((p) => p.items);
  const all = items.map((i, n) => show(i, n)).join('\n');
  for (const s of ['Morning Run', 'Fix duplicate recipes after offline sync', 'dropping the weekly digest', 'reshoot the storefront on November 24', 'water the plants']) assert.ok(all.includes(s), s);
  assert.ok(!/^(File|Settings)$/m.test(all));
  assert.equal(all.split('A receipt was sent to your email.').length, 2);
  assert.ok(items.every((i, n) => !n || i.start >= items[n - 1].start || parts.some((p) => p.items[0] === i)));
  assert.equal(items.find((i) => i.app === 'VS Code')!.project, 'Orchard');
  const sent = accept(said('Sent build 48 to testers.', 'Build 48 was sent to the group Friends', 0, 'projects'), items)[0].proofs[0];
  assert.equal(sent.start, from + 11 * HOUR + 40 * MIN, 'the proof knows when the words were first seen');
  assert.deepEqual((await dayParts(config, from, to)).map((p) => p.hash), parts.map((p) => p.hash));
});

test('the second made up day reads the same way, with its secrets gone', async () => {
  const c = testConfig({ projects: [DAYS[1].project] });
  DAYS[1].make(c.rawDir).db.close();
  const all = JSON.stringify(await dayParts(c, ...dayRange(DAYS[1].key)));
  for (const x of ['Cache thumbnails', 'interview section', 'lentil soup', 'canal paper is now due']) assert.ok(all.includes(x), x);
  for (const x of ['swordfish', 'ghp_']) assert.ok(!all.includes(x), x);
});

test('every record gets an answer, and a skipped one is asked about again', async () => {
  const items = [item('Fixed the login bug in Orchard'), item('A page of news about the weather'), item('You: Saturday at 7 at Kumo works for me')];
  const row = (record: number, quote: string, note: string, group = 'life') => ({ record, shows: note, notes: note ? [{ quote, note, group }] : [] });
  const asked: string[] = [];
  reply = (s, p) => {
    if (kind(s) !== 'extract') return { why: '', ok: true };
    asked.push(p);
    return { records: asked.length === 1 ? [row(1, 'Fixed the login bug', 'Fixed the login bug in Orchard.', 'projects'), row(2, '', '')] : [row(3, 'Saturday at 7 at Kumo', 'Planned to eat at Kumo on Saturday.')] };
  };
  const kept = await readPart(await model(), { items } as any);
  assert.deepEqual(kept.map((d) => d.text), ['Fixed the login bug in Orchard.', 'Planned to eat at Kumo on Saturday.']);
  assert.equal(asked.length, 2);
  assert.ok(asked[1].includes('Kumo') && !asked[1].includes('login'));
  const shape = ollama.calls.findLast((c) => c.path === '/api/chat' && kind(c.body.messages[0].content) === 'extract')!.body.format;
  assert.equal(shape.properties.records.minItems, 1);
  reply = honest;
});

test('the third made up day reads the same way, with its secrets gone', async () => {
  const c = testConfig({ projects: [DAYS[2].project] });
  DAYS[2].make(c.rawDir).db.close();
  const all = JSON.stringify(await dayParts(c, ...dayRange(DAYS[2].key)));
  for (const x of ['Add dark mode', 'passport', 'Quiz 2', 'violin']) assert.ok(all.includes(x), x);
  for (const x of ['marble77', 'AKIA']) assert.ok(!all.includes(x), x);
});

test('days with agents, videos and games keep what is yours apart', async () => {
  const [mine, , held] = [DAYS[4], 0, HELD_OUT];
  const read = async (d: typeof mine) => { const c = testConfig({ projects: [d.project] }); d.make(c.rawDir).db.close(); return (await dayParts(c, ...dayRange(d.key))).flatMap((p) => p.items); };
  const [a, b] = [await read(mine), await read(held)];
  for (const items of [a, b]) {
    assert.ok(items.filter((i) => i.agent).length >= 2);
    assert.ok(items.some((i) => i.source === 'mic'));
  }
  const said = a.find((i) => i.text.startsWith('I need ammo'))!;
  assert.match(show(said, 1), /while this was open: Game, Star Freighter/);
  const all = JSON.stringify(a);
  for (const x of ['Merged pull request 52', 'smoke detector', 'chapter nine']) assert.ok(all.includes(x), x);
  for (const x of ['lighthouse', 'plum88', 'glpat']) assert.ok(!all.includes(x), x);
  const other = JSON.stringify(b);
  for (const x of ['Released version 1.9', 'oil change']) assert.ok(other.includes(x), x);
  for (const x of ['winter storms', 'heron51']) assert.ok(!other.includes(x), x);
});

test('the fourth made up day reads the same way, with its secrets gone', async () => {
  const c = testConfig({ projects: [DAYS[3].project] });
  DAYS[3].make(c.rawDir).db.close();
  const all = JSON.stringify(await dayParts(c, ...dayRange(DAYS[3].key)));
  for (const x of ['Quote commas', 'four dollars a month', 'room 214', 'four fifteen', '3 books renewed', '2 failed']) assert.ok(all.includes(x), x);
  for (const x of ['tangerine', 'xoxb']) assert.ok(!all.includes(x), x);
});

test('short lines that settle something are kept, and menus are not', async () => {
  const c = testConfig();
  const raw = new RawDb(c.rawDir);
  const t = new Date(2026, 10, 10, 9).getTime();
  for (let i = 0; i < 6; i++) raw.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,full_text) VALUES(?,?,?,?,?,1,?)')
    .run(stamp(t + i * 30_000), 'chrome.exe', 'Shop', 'https://shop.example/done', 'click', 'Open menu\nMy account\nOrder confirmed\nYou: yes\nSam: shall we ship it on Monday then?');
  raw.db.close();
  const [part] = await dayParts(c, ...dayRange(DAY_KEY));
  assert.equal(part.items[0].text, 'Order confirmed\nYou: yes\nSam: shall we ship it on Monday then?');
});

test('what a chat already showed on an earlier day did not happen today', async () => {
  const c = testConfig();
  const raw = new RawDb(c.rawDir);
  const add = (t: number, app: string, text: string) => { for (let i = 0; i < 4; i++) raw.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,full_text) VALUES(?,?,?,?,?,1,?)').run(stamp(t + i * 30_000), app, app, null, 'click', text); };
  const old = 'Merged pull request 41, the pie list loads again\nYou: leave out the paper map for this week\nYou: yes, do it';
  add(from - 3 * HOUR, 'HelperBot.exe', old);
  add(from - 2 * HOUR, 'notepad.exe', 'Water the tall ferns near the back door');
  add(from + 9 * HOUR, 'HelperBot.exe', `${old}\nMerged pull request 42, the pie list loads again\nYou: print the garden plan on green paper`);
  add(from + 10 * HOUR, 'notepad.exe', 'Water the tall ferns near the back door');
  raw.db.close();
  const items = (await dayParts(c, from, to)).flatMap((p) => p.items);
  assert.equal(items[0].text, 'You: yes, do it\nMerged pull request 42, the pie list loads again\nYou: print the garden plan on green paper', 'short words and new numbers are new');
  assert.equal(items[1].text, 'Water the tall ferns near the back door', 'only chats keep old messages');
  const senses = { atOnce: 1, hear: async () => null, look: async (i: Item) => [{ t: i.start, id: 1, text: 'The person said to leave out the paper map for this week', by: 'person' as const }, { t: i.start, id: 1, text: 'The person won a round of Freighter', by: 'person' as const }] };
  const shot = new RawDb(c.rawDir);
  shot.db.exec("UPDATE frames SET snapshot_path='a.jpg'");
  shot.db.close();
  const seen = (await dayParts(c, from, to, senses)).flatMap((p) => p.items);
  assert.deepEqual(seen[0].saw!.map((s) => s.text), ['The person won a round of Freighter'], 'nor does an old message in a picture');
});

test('empty notes, and notes about only looking, are thrown out', () => {
  const items = [item('Used couch, 80 dollars, pick up today in town')];
  const say = (note: string) => accept({ notes: [{ record: 1, quote: 'Used couch, 80 dollars', note, group: 'life' }] }, items).length;
  for (const n of ['Nothing.', 'You did nothing', 'Saw a used couch.', 'Searched for a used couch.', 'Congratulated someone on a used couch.']) assert.equal(say(n), 0, n);
  assert.equal(say('Planned to pick up a used couch today.'), 1);
});

test('work in an agents window is written down as the agents work', () => {
  for (const [app, title, site] of [['HelperBot', '', null], ['Claude', 'New chat', null], ['Terminal', 'Claude Code', null], ['Chrome', 'Fix the menu', 'claude.ai']] as const) assert.ok(isAgent(app, title, site), app);
  for (const [app, title, site] of [['Terminal', 'orchard', null], ['VS Code', 'claude.ts, orchard', null], ['Chrome', 'Real estate agent', 'homes.example']] as const) assert.ok(!isAgent(app, title, site), title);
  assert.ok(isAgent('Helper', '', null, ['helper']));
  const text = 'Merged pull request 41, the menu opens again\nBlocked until the tester frees the phone\nYou: approved, go with the blue icon\nHanded the export back to the checker';
  const items = [item(text, { app: 'HelperBot', agent: true })];
  const one = (quote: string, note: string) => accept({ notes: [{ record: 1, quote, note, group: 'projects' }] }, items)[0]?.text;
  assert.equal(one('Merged pull request 41, the menu opens again', 'Merged pull request 41 so the menu opens again.'), 'Your agents merged pull request 41 so the menu opens again.');
  assert.equal(one('Merged pull request 41, the menu opens again', 'Your agents merged pull request 41.'), 'Your agents merged pull request 41.');
  assert.equal(one('approved, go with the blue icon', 'Approved the blue icon.'), 'Approved the blue icon.');
  assert.equal(one('Blocked until the tester frees the phone', 'Blocked until the tester frees the phone.'), undefined);
  assert.equal(one('Handed the export back to the checker', 'Handed the export back to the checker.'), undefined);
  assert.equal(accept({ notes: [{ record: 1, quote: 'Fixed the login bug', note: 'Your agents fixed the login bug.', group: 'projects' }] }, [item('Fixed the login bug in Orchard')]).length, 0);
});

test('a plan that an agent or a document wrote is not your plan', async () => {
  const read = async (it: Item, quote: string, note: string, who: object = {}) => {
    const asked: string[] = [];
    reply = (s) => { const k = kind(s); asked.push(k); return k === 'extract' ? said(note, quote, 1, 'projects') : k === 'who' ? { why: '', ...who } : k === 'mend' ? { notes: [] } : { why: '', ok: true }; };
    const dropped: any[] = [];
    const kept = await readPart(await model(), { items: [it] } as any, dropped);
    reply = honest;
    return { kept: kept.map((d) => d.text), asked, why: dropped.map((d) => d.why).join(' ') };
  };
  const bot = item('I will measure the export again on Thursday\nYou: drop the paper map', { app: 'HelperBot', agent: true });
  const plan = await read(bot, 'I will measure the export again on Thursday', 'Planned to measure the export again on Thursday.', { writer: 'ai' });
  assert.deepEqual(plan.kept, []);
  assert.match(plan.why, /an AI agent wrote this/);
  const yours = await read(bot, 'drop the paper map', 'Decided to drop the paper map.', { writer: 'ai' });
  assert.deepEqual([yours.kept, yours.asked.includes('who')], [['Decided to drop the paper map.'], false], 'your own line needs no question');
  const typed = item('Please start on the summer trip list now', { app: 'Claude', agent: true });
  assert.equal((await read(typed, 'start on the summer trip list', 'Decided to start on the summer trip list.', { writer: 'person' })).kept.length, 1);
  const page = item('We print the pie contest in the spring issue', { app: 'Notion' });
  assert.deepEqual((await read(page, 'We print the pie contest in the spring issue', 'Decided to print the pie contest in the spring issue.', { writer: 'page' })).kept, []);
  const booked = item('Your visit is booked\nDentist, Thursday at 10:30 AM');
  assert.equal((await read(booked, 'Dentist, Thursday at 10:30 AM', 'Scheduled a dentist visit on Thursday.', { writer: 'receipt' })).kept.length, 1);
  const chat = item('Petra: climbing on Sunday?\nYou: yes, works for me', { app: 'WhatsApp' });
  assert.deepEqual((await read(chat, 'climbing on Sunday', 'Planned to go climbing with Petra on Sunday.', { writer: 'other' })).kept.length, 1);
  const order = item('You may deploy to the test database', { source: 'mic', app: null });
  assert.deepEqual((await read(order, 'You may deploy to the test database', 'Learned that you may deploy to the test database.', { speaker: 'person' })).kept, []);
  assert.equal((await read(order, 'You may deploy to the test database', 'Learned that you may deploy to the test database.', { speaker: 'other' })).kept.length, 1);
  const rules = item('The pool closes at nine on weekdays\nWritten by the town office', { app: 'Notion' });
  const learned = 'Learned that the pool closes at nine on weekdays.';
  const open = await read(rules, 'The pool closes at nine on weekdays', learned, { reader: 'anyone' });
  assert.deepEqual([open.kept, open.asked.includes('mend')], [[], false], 'a page for anyone is not news for you, and it is not reworded');
  assert.equal((await read(rules, 'The pool closes at nine on weekdays', learned, { reader: 'you' })).kept.length, 1);
  const draft = item('Lighthouse report, second draft\nThe lamp part still needs two photos', { app: 'Word' });
  const mine = await read(draft, 'The lamp part still needs two photos', 'Noted that the lamp part still needs two photos.', { reader: 'anyone' });
  assert.deepEqual([mine.kept.length, mine.asked.length], [1, 2], 'what your own draft still needs is your work, so nobody asks who it is for');
  const guide = item('Every report needs two photos', { app: 'Word' });
  assert.deepEqual((await read(guide, 'Every report needs two photos', 'Learned that every report needs two photos.', { reader: 'anyone' })).kept, [], 'a rule in a file is still for anyone');
  const bots = item('shipbot: Merged pull request 12, the menu opens again', { app: 'Discord' });
  assert.deepEqual((await read(bots, 'Merged pull request 12, the menu opens again', 'Merged pull request 12 for the menu.')).kept, []);
  const posted = item('Merged pull request 12, the menu opens again', { app: 'Discord' });
  const merged = async (who: object) => (await read(posted, 'Merged pull request 12, the menu opens again', 'Merged pull request 12 for the menu.', who)).kept.length;
  assert.deepEqual([await merged({ writer: 'page' }), await merged({ writer: 'person' })], [0, 1], 'a post with no name on it is only yours when you wrote it');
  const rule = item('You may not touch the export folder', { app: 'HelperBot', agent: true });
  assert.deepEqual((await read(rule, 'You may not touch the export folder', 'Agreed you may not touch the export folder.', { writer: 'person' })).kept, [], 'an order you typed is about the agent');
  const boss = item('My boss told me to lead the garden tour', { source: 'mic', app: null });
  const lead = await read(boss, 'told me to lead the garden tour', 'Learned that you must lead the garden tour.', { speaker: 'person' });
  assert.deepEqual([lead.kept.length, lead.asked.includes('who')], [1, false], 'news about "me" is yours, whoever hears it');
  const pull = item('Merged pull request 12, the menu opens again', { app: 'Chrome' });
  assert.equal((await read(pull, 'Merged pull request 12, the menu opens again', 'Merged pull request 12 for the menu.')).kept.length, 1);
  const beside = item('Quiet Harbor playlist', { app: 'Spotify', saw: [{ t: from + HOUR, id: 5, text: 'Export page built, measured on Friday', by: 'ai' }] });
  assert.match(show(beside, 1), /measured on Friday \(from an AI agent\)/);
  assert.equal(accept(said('Built the export page.', 'Export page built', 1, 'projects'), [beside])[0].text, 'Your agents built the export page.');
});

test('notes that name nothing are thrown out, and the time read in a record is cut off', () => {
  for (const t of ['Planned to change the plan.', 'Finished the work on something.', 'Decided to finish it anyway.']) assert.ok(vague(t), t);
  for (const t of ['Planned to call Grandma on Sunday.', 'Worked on my-app.', 'Agreed to dinner at 7.', 'Started the new essay.']) assert.ok(!vague(t), t);
  const it = item('Merged the menu fix into Orchard. Tuesday, November 10, 2026');
  const one = (note: string) => accept({ notes: [{ record: 1, quote: 'Merged the menu fix into Orchard', note, group: 'projects' }] }, [it])[0]?.text;
  assert.equal(one('Merged the menu fix into Orchard on Tuesday, November 10, 2026.'), 'Merged the menu fix into Orchard.');
  assert.equal(one('Spoke near mic at 9:00 PM.'), undefined);
  const booked = item('Seat to Port Ellery on Saturday, November 14 at 7:40 AM is booked');
  assert.equal(accept({ notes: [{ record: 1, quote: 'Seat to Port Ellery', note: 'Booked a seat to Port Ellery at 7:40 AM.', group: 'life' }] }, [booked])[0].text, 'Booked a seat to Port Ellery at 7:40 AM.');
});

test('the speakers only count around a call, and their echo in the mic never does', async () => {
  const t = new Date(2026, 10, 10, 9).getTime();
  const day = async (app: string) => {
    const c = testConfig();
    const raw = new RawDb(c.rawDir);
    for (let i = 0; i < 6; i++) raw.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,full_text) VALUES(?,?,?,?,?,1,?)')
      .run(stamp(t + i * 30_000), app, 'Room', null, 'click', 'Nothing much to read in this window');
    const say = (at: number, text: string, mic: number) => raw.db.prepare('INSERT INTO audio_transcriptions(audio_chunk_id,offset_index,timestamp,transcription,is_input_device,start_time,end_time) VALUES(1,0,?,?,?,0,10)').run(stamp(at), text, mic);
    say(t + 5_000, 'The exam covers chapters four to six and nothing after that', 0);
    say(t + 7_000, 'exam covers chapters four to six and nothing after', 1);
    say(t + 120_000, 'Okay I will read chapter five tonight then', 1);
    raw.db.close();
    return (await dayParts(c, ...dayRange(DAY_KEY))).flatMap((p) => p.items).filter((i) => i.source !== 'screen').map((i) => [i.source, i.text]);
  };
  assert.deepEqual(await day('vlc.exe'), [['mic', 'Okay I will read chapter five tonight then']]);
  assert.deepEqual(await day('Zoom.exe'), [['pc', 'The exam covers chapters four to six and nothing after that'], ['mic', 'Okay I will read chapter five tonight then']]);
  const heard = item('The exam covers chapters four to six and nothing after that', { source: 'pc', app: null });
  const one = (note: string) => accept({ notes: [{ record: 1, quote: 'The exam covers chapters four to six', note, group: 'school' }] }, [heard]).length;
  assert.equal(one('Learned that the exam covers chapters four to six.'), 1);
  assert.equal(one('Planned to cover chapters four to six for the exam.'), 0);
});

test('your own work still shows when agents did a lot, and one pull request is one note', async () => {
  const d = (text: string): Draft => ({ group: 'projects', text, ms: MIN, proofs: [{ start: from, end: to, source: 'screen', app: null, site: null, project: null, quote: 'x' }] });
  reply = () => ({ keep: [1, 2, 3, 4, 5, 6, 7] });
  const notes = await choose(await model(), [d('Your agents merged PR #1 for the menu.'), d('Your agents merged PR #1 on the login page today.'), d('Your agents built the export.'), d('Your agents fixed the calendar.'),
    d('Your agents released the beta.'), d('Decided to drop the newsletter.'), d('Ordered new boots.')]);
  assert.equal(notes.filter((n) => n.text.startsWith('Your agents')).length, 3);
  assert.equal(notes.filter((n) => n.text.includes('#1')).length, 1);
  assert.equal(notes.length, 5);
});

test('secrets and private windows never reach the AI', async () => {
  const all = JSON.stringify(await dayParts(config, from, to));
  for (const s of ['hunter2', 'sk-test', '4111 1111']) assert.ok(!all.includes(s), s);
  assert.equal(scrub('Your verification code is 482913 today'), 'Your verification code is [hidden] today');
  assert.equal(scrub('Code review in December 2026, build 48213'), 'Code review in December 2026, build 48213');
  const c = testConfig();
  const raw = madeUpDay(c.rawDir);
  raw.db.exec("UPDATE frames SET full_text = 'Bank of America says your balance is low this week', window_name = 'Notes about life' WHERE window_name LIKE 'Theo%'");
  raw.db.exec("UPDATE frames SET browser_url = 'http://vitoz.localhost:3737/', full_text = 'You planned to eat the moon with a spoon' WHERE window_name LIKE 'Priya%'");
  raw.db.close();
  const mixed = JSON.stringify(await dayParts(c, from, to));
  assert.ok(!mixed.includes('balance is low'));
  assert.ok(!mixed.includes('eat the moon'));
});

test('a note without real proof is thrown out', () => {
  const items = [item('You: yes, Saturday at 7 at Kumo works for me'), item('Fixed the login bug in Orchard today', { app: 'Terminal' })];
  const ok = (a: unknown) => accept(a, items).length;
  assert.equal(ok(said('Planned dinner at Kumo on Saturday.', 'Saturday at 7 at Kumo works for me')), 1);
  assert.equal(ok(said('Planned dinner at Kumo on Saturday.', 'Saturday at 8 at Kumo works for me')), 0);
  assert.equal(ok(said('Planned dinner with Maya on Saturday.', 'Saturday at 7 at Kumo works for me')), 0);
  assert.equal(ok(said('Planned dinner for 9 at Kumo.', 'Saturday at 7 at Kumo works for me')), 0);
  assert.equal(ok(said('Planned dinner at Kumo.', 'Kumo')), 0);
  assert.equal(ok(said('Planned dinner at Kumo.', 'Saturday at 7 at Kumo works for me', 1, 'money')), 0);
  assert.equal(ok({ notes: 'none' }), 0);
  assert.equal(ok(null), 0);
  // The words win over a miscounted record.
  assert.equal(accept(said('Fixed the login bug in Orchard', 'Fixed the login bug in Orchard', 1, 'projects'), items)[0].proofs[0].app, 'Terminal');
});

test('names and numbers must be in the proof', () => {
  assert.equal(invented('Sent build 48 to testers.', 'Build 48 was sent to 14 testers'), null);
  assert.equal(invented('Sent build 49 to testers.', 'Build 48 was sent to 14 testers'), '49');
  assert.equal(invented("Planned dinner at Theo's place.", 'Theo: come over'), null);
  assert.equal(invented('Orchard got a fix.', 'fixed a recipe'), 'Orchard');
  assert.equal(invented('Wrote an essay.', 'essay draft'), null);
});

test('dates can be shortened, counts cannot be made up', () => {
  assert.equal(invented('Learned that the exam moved to Nov 19.', 'exam is moved to Thursday, November 19'), null);
  assert.equal(invented('Learned that the exam moved to Thu, November 19th.', 'exam is moved to Thursday, November 19'), null);
  assert.equal(invented('Learned that the exam moved to Dec 19.', 'exam is moved to Thursday, November 19'), 'Dec');
  const said2 = 'Tuesday the seventeenth at two thirty works for me';
  assert.equal(invented('Booked a cleaning for Tuesday 17th at 2:30.', said2), null);
  assert.equal(invented('Booked a cleaning for Tuesday 17th at 2:45.', said2), '2:45');
  assert.equal(invented('Booked a cleaning for November 17th.', said2), 'November');
  assert.equal(invented('Planned to pay 23 people.', 'twenty three people'), null);
  assert.equal(invented('Planned dinner at 2:30.', 'two people, thirty chairs'), '2:30');
  assert.equal(invented('Sent it to fourteen testers.', 'sent to 14 testers'), null);
  assert.equal(invented('Sent it to fifteen testers.', 'sent to 14 testers'), 'fifteen');
});

test('a failed note gets one repair, and must pass every check again', async () => {
  const part = { hash: 'x', items: [item('Submitted! Your file Lab 6 report was turned in at 1:39 PM.')] };
  const run = async (fix: string) => {
    reply = (s) => kind(s) === 'extract' ? said('Turned in the Lab 6 report for BIO 210.', 'Lab 6 report was turned in', 1, 'school')
      : kind(s) === 'mend' ? said(fix, 'Lab 6 report was turned in', 1, 'life') : { why: '', ok: true };
    const out = await readPart(await model(), part);
    reply = honest;
    return out;
  };
  const [good] = await run('Turned in the Lab 6 report.');
  assert.equal(good.text, 'Turned in the Lab 6 report.');
  assert.equal(good.group, 'school');
  assert.equal((await run('Turned in the Lab 7 report.')).length, 0);
});

test('a second look can turn a note down', async () => {
  reply = (s, p) => (kind(s) === 'check' ? { why: 'only a plan', ok: false } : honest(s, p));
  const dropped: any[] = [];
  const part = { hash: 'x', items: [item('Decided to drop the weekly digest for good.')] };
  assert.equal((await readPart(await model(), part, dropped)).length, 0);
  assert.match(dropped[0].why, /only a plan/);
  reply = honest;
  assert.equal((await readPart(await model(), part)).length, 1);
});

test('repeats join up, and choosing never rewrites', async () => {
  const d = (text: string, ms = MIN): Draft => ({ group: 'life', text, ms, proofs: [{ start: from, end: to, source: 'mic', app: null, site: null, project: null, quote: text }] });
  assert.ok(alike('Planned dinner with Theo on Saturday.', 'Planned Saturday dinner with Theo.'));
  assert.ok(!alike('Fixed the sync bug in Orchard.', 'Fixed the search page in Orchard.'));
  reply = (s) => (kind(s) === 'pick' ? { keep: [99, 2, 2, 'x', 1] } : {});
  const out = await choose(await model(), [d('Planned dinner with Theo on Saturday.', 5 * MIN), d('Planned Saturday dinner with Theo.'), d('Ordered hiking boots.')]);
  assert.deepEqual(out.map((x) => x.text).sort(), ['Ordered hiking boots.', 'Planned dinner with Theo on Saturday.']);
  assert.equal(out.find((x) => /Theo/.test(x.text))!.proofs.length, 2);
  reply = honest;
});

test('talks only to this PC, one short answer at a time, and frees the card', async () => {
  const m = await openModel('qwen3.5:9b', 'cpu', new AbortController().signal);
  await m.ask({ system: 'You check', prompt: 'x', schema: { type: 'object' } });
  const { body } = ollama.calls.filter((c) => c.path === '/api/chat').at(-1)!;
  assert.equal(body.options.num_gpu, 0);
  assert.equal(body.think, false);
  assert.deepEqual(body.format, { type: 'object' });
  await m.release();
  assert.equal(ollama.calls.filter((c) => c.path === '/api/generate').at(-1)!.body.keep_alive, 0);
  await assert.rejects(openModel('big-model:cloud', 'gpu', new AbortController().signal), /cloud/);
  process.env.VITOZ_OLLAMA = 'http://example.com:11434';
  assert.equal(address(), 'http://127.0.0.1:11434');
  process.env.VITOZ_OLLAMA = ollama.url;
  await assert.rejects(openModel('other:1b', 'gpu', new AbortController().signal), /not on this PC/);
});

test('steps aside for other work on the card', async () => {
  assert.equal(await place(async () => '900, 8188, 3\n'), 'gpu');
  assert.equal(await place(async () => '6900, 8188, 3\n'), 'cpu');
  assert.equal(await place(async () => '900, 8188, 97\n'), 'cpu');
  assert.equal(await place(async () => { throw new Error('no nvidia-smi'); }), 'cpu');
});

test('reads answers from versions that skip the format', async () => {
  const odd = await fakeOllama(honest, { badChat: true });
  process.env.VITOZ_OLLAMA = odd.url;
  try {
    assert.ok((await readPart(await model(), { hash: 'x', items: [item('Decided to drop the weekly digest for good.')] })).length);
    assert.deepEqual(readJson('<think>{"a":1}</think>```json\n{"b":2}\n```'), { b: 2 });
    assert.equal(readJson('no'), null);
    const seen: number[] = [];
    await pull('qwen3.5:4b', (x) => seen.push(x), new AbortController().signal);
    assert.equal(seen.at(-1), 1);
  } finally { odd.close(); process.env.VITOZ_OLLAMA = ollama.url; }
});

test('opens a closed Ollama, closes it after, and leaves an open one alone', { skip: process.platform === 'win32' }, async () => {
  const before = ollama.calls.length;
  await (await wake(() => assert.fail('not needed')))();
  assert.ok(ollama.calls.length > before);
  const dir = temp();
  const port = 20000 + Math.floor(Math.random() * 20000);
  writeFileSync(join(dir, 'ollama'), `#!${process.execPath}\nrequire('http').createServer((q, r) => r.end('{}')).listen(Number(process.env.OLLAMA_HOST.split(':')[1]), '127.0.0.1');`, { mode: 0o755 });
  process.env.VITOZ_OLLAMA = `http://127.0.0.1:${port}`;
  try {
    const close = await wake(() => join(dir, 'ollama'));
    assert.ok((await fetch(address())).ok);
    await close();
    await assert.rejects(fetch(address()));
    await assert.rejects(wake(() => null), /not installed/);
    await assert.rejects(wake(() => '/bin/false'), /did not start/);
  } finally { process.env.VITOZ_OLLAMA = ollama.url; }
});

test('remembers the model while Ollama is closed', async () => {
  let list: any = null;
  let here = true;
  const { w } = writer({ models: async () => list, found: () => here });
  await w.look();
  assert.equal(w.ready, 'no-model');
  list = [{ name: 'm', size: 1 }];
  await w.look();
  assert.equal(w.ready, 'yes');
  list = null;
  await w.look();
  assert.equal(w.ready, 'yes');
  here = false;
  await w.look();
  assert.equal(w.ready, 'no-ollama');
});

const quiet: Model = { name: 'm', ask: async ({ system, prompt }) => byRecord(system, prompt, honest(system, prompt)), release: async () => {} };
function writer(over = {}, now = to + 5 * HOUR) {
  const c = testConfig({ rawDir: config.rawDir, notes: { on: true, at: '04:15', model: 'm' } });
  const ledger = new Ledger(':memory:');
  const o = { now, free: true };
  const w = new Writer(c, ledger, () => o.free, () => {}, {
    now: () => o.now, open: async () => quiet, place: async () => 'gpu', memory: () => true, models: async () => [{ name: 'm', size: 1 }], wake: async () => async () => {}, found: () => true, ...over,
  });
  return { w, ledger, o, c };
}
const done = async (w: Writer) => { while (w.job) await new Promise((r) => setTimeout(r, 5)); };

test('writes yesterday at night, once, and only while you are away', async () => {
  const { w, ledger, o, c } = writer();
  await ingest(ledger, c, o.now);
  await w.look();
  o.free = false; w.tick();
  assert.equal(w.job, null);
  o.free = true; o.now = to + 2 * HOUR; w.tick();
  assert.equal(w.job, null, 'too early');
  o.now = to + 5 * HOUR; w.tick();
  assert.equal(w.job!.day, DAY_KEY);
  await done(w);
  const v = w.view(DAY_KEY);
  assert.equal(v.whole, true);
  assert.ok(v.list.length >= 1);
  assert.ok(v.list[0].proofs[0].quote.length > 5);
  w.tick();
  assert.equal(w.job, null, 'already written');
});

test('catches up on a missed night, and gives up once the raw data is gone', async () => {
  const { w, ledger, o, c } = writer({}, to + 3 * DAY + 20 * HOUR);
  await ingest(ledger, c, o.now, 200);
  await w.look();
  assert.equal(w.due(), DAY_KEY);
  o.now = to + 9 * DAY;
  assert.equal(w.due(), null);
});

test('stops when you come back, and picks up where it was', async () => {
  let asked = 0;
  let gate: () => void = () => {};
  const slow: Model = { ...quiet, ask: async (a) => { asked++; if (asked === 3) { await new Promise<void>((r) => { gate = r; }); throw new Error('cut off'); } return quiet.ask(a); } };
  const two = async () => [0, 1].map((n) => ({ hash: `h${n}`, items: [item('Reading along with nothing to say here.', { start: from + n * HOUR })] }));
  const { w, ledger, o, c } = writer({ open: async () => slow, parts: two });
  await ingest(ledger, c, o.now);
  await w.look();
  w.tick();
  while (asked < 3) await new Promise((r) => setTimeout(r, 5));
  o.free = false; w.tick(); gate();
  await done(w);
  assert.equal(ledger.noteDay(DAY_KEY), null);
  assert.ok(ledger.part(DAY_KEY, 'h0', 'm'));
  o.free = true; w.tick();
  await done(w);
  assert.ok(ledger.noteDay(DAY_KEY)!.whole);
  assert.equal(asked, 5, 'the finished part is not read twice, and each start first asks which programs are games');
  assert.equal(ledger.part(DAY_KEY, 'h0', 'm'), null, 'scraps are cleared');
});

test('a failed night is not marked done, and one bad part does not block the day', async () => {
  let bad = true;
  const { w, ledger, o, c } = writer({ open: async () => { if (bad) throw new Error('boom'); return quiet; } });
  await ingest(ledger, c, o.now);
  await w.write(DAY_KEY, true);
  assert.equal(ledger.noteDay(DAY_KEY), null);
  assert.equal(w.view(DAY_KEY).problem!.code, 'failed');
  bad = false;
  await w.write(DAY_KEY, true);
  assert.ok(ledger.noteDay(DAY_KEY)!.whole);

  const three = async () => [0, 1, 2].map((n) => ({ hash: `h${n}`, items: [item(n === 1 ? 'POISON in this one, sadly' : 'Decided to keep part number words here.')] }));
  const s = writer({ parts: three, open: async () => ({ ...quiet, ask: async (a: any) => { if (a.prompt.includes('POISON')) throw new Error('no'); return quiet.ask(a); } }) });
  await s.w.write(DAY_KEY, true);
  assert.equal(s.w.view(DAY_KEY).missed, 1);
  assert.equal(s.w.view(DAY_KEY).list.length, 1);
});

test('today can be written early, then once more when it is over', async () => {
  const { w, ledger, o, c } = writer({}, from + 14 * HOUR);
  await ingest(ledger, c, o.now);
  await w.write(DAY_KEY, true);
  assert.equal(ledger.noteDay(DAY_KEY)!.whole, false);
  o.now = to + 5 * HOUR;
  await ingest(ledger, c, o.now);
  assert.equal(w.due(), DAY_KEY);
  assert.equal(dayKey(from), DAY_KEY);
});

test('the answer key tells right from made up', () => {
  const [a, b, c, d] = grade([
    { group: 'projects', text: 'Fixed duplicate recipes after offline sync in Orchard.' }, { group: 'life', text: 'Bought a sailboat.' },
    { group: 'school', text: 'Finished the wetlands essay.' }, { group: 'life', text: 'Planned dinner with Theo on Saturday.' }]);
  assert.ok(a.fact && d.fact);
  assert.ok(b.trap);
  assert.equal(c.fact, null);
});

test('each sense gets its own question, and made up facts are dropped', async () => {
  const thing = (id: string) => load(THINGS.find((t) => t.id === id)!, temp())!;
  const [chart, noise, file] = [thing('chart'), thing('noise with no words'), thing('text file')];
  assert.ok(Buffer.from(chart.pictures![0], 'base64').subarray(1, 4).equals(Buffer.from('PNG')));
  const wav = Buffer.from(noise.sound!, 'base64');
  assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.length, 44 + wav.readUInt32LE(40));
  const m = await model();
  reply = (s) => s.startsWith('You write down') ? { heard: 'Pick up the posters before Friday at five.' } : s.startsWith('You check facts') ? { wrong: [1] }
    : s.startsWith('You say') ? { facts: ['May was highest.', 'July was highest.', ' '] } : { facts: ['Pick up the posters before Friday at 5.', 'Pick up the posters with Karen.', ''] };
  const from = ollama.calls.length;
  assert.deepEqual(await sense(m, { pictures: chart.pictures, sound: noise.sound }), { heard: 'Pick up the posters before Friday at five.', facts: ['July was highest.', 'Pick up the posters before Friday at 5.'] });
  const media = ollama.calls.slice(from).map((c) => c.body.messages[1].images);
  assert.deepEqual(media, [[noise.sound], chart.pictures, chart.pictures, undefined]);
  reply = () => ({ heard: ' ', facts: [' '] });
  assert.deepEqual(await sense(m, noise), { heard: '', facts: [] });
  reply = (_, p) => ({ facts: p.includes('Thursday') ? ['The boat check moved to Thursday.'] : [] });
  assert.deepEqual((await sense(m, file)).facts, ['The boat check moved to Thursday.']);
  assert.deepEqual(await abilities('qwen3.5:9b'), ['completion', 'vision', 'audio']);
  assert.deepEqual(await onCard('qwen3.5:9b'), { bytes: 100, card: 0.8 });
  await m.release();
  assert.equal(await onCard('qwen3.5:9b'), null, 'gone before we go on');
  reply = honest;
});

test('a note about the recording is not a note about the day', () => {
  const items = [item('Tuesday the seventeenth at two thirty works for me')];
  const why: any[] = [];
  assert.equal(accept(said('Spoke near your mic on Tuesday the seventeenth.', 'Tuesday the seventeenth at two thirty'), items, why).length, 0);
  assert.match(why[0].why, /recording/);
});

test('the media answer key catches a lie, a mix up and an invention', () => {
  const j = (id: string, facts: string[], heard = '') => judge(THINGS.find((t) => t.id === id)!, facts, heard);
  assert.deepEqual(j('chart', ['July had the most visitors.', 'August had the fewest.']), { found: 2, of: 2, wrong: null });
  assert.ok(j('chart', ['August had the most visitors.', 'July had the fewest.']).wrong);
  assert.ok(j('chat', ['You chose the grey tiles.']).wrong);
  assert.equal(j('chat', ['Marlo said the grey tiles are out of stock.', 'You agreed to the sand tiles.', 'Marlo starts Wednesday at 8.']).wrong, null);
  assert.equal(j('list with ticks', ['Borrowing two tables and sorting the old books are done.', 'Printing the signs and getting change from the bank are not done.']).wrong, null);
  assert.ok(j('list with ticks', ['Printing the signs is done.']).wrong);
  assert.equal(j('list with ticks', ['Borrow two tables is done.', 'Print the signs is not done.', 'Get change from the bank is not done.']).wrong, null);
  assert.equal(j('note to self', ['You decided to paint the studio wall dark green, not blue.', 'You still need to buy two rollers.']).found, 2);
  assert.equal(j('note to self', ['You decided to paint the studio wall dark green, not blue.']).wrong, null);
  assert.equal(j('list with ticks', ['Tasks include Borrow two tables (checked), Print the signs (unchecked), Sort the old books (checked), and Get change from the bank (unchecked).']).wrong, null);
  assert.ok(j('list with ticks', ['Borrow two tables (unchecked).']).wrong);
  assert.equal(j('chart', ['July has the highest number.', 'September has more than August.']).found, 1);
  assert.equal(j('voicemail', ['Dina says the posters are ready.', 'Pick them up before Friday at five.']).found, 3);
  assert.ok(j('noise with no words', [], 'thank you for watching').wrong);
  assert.equal(j('noise with no words', []).wrong, null);
  assert.equal(j('text file', ['The boat check moved from Monday to Thursday.', 'You bring the paint.', 'A second trip in May is only an idea.']).wrong, null);
  assert.equal(j('screen video with a voice', ['The library card was renewed until June 30.', 'You will get it on Saturday.']).found, 3);
});

test('what you may or must do is found wherever it stands in a note', () => {
  for (const t of ["You said you must water the ferns.", "Decided you're no longer allowed to use the blue printer.", 'You are not allowed to park there.']) assert.ok(MAY_OR_MUST.test(t), t);
  for (const t of ['Told Sam the meeting moved.', 'Planned to water the ferns.']) assert.ok(!MAY_OR_MUST.test(t), t);
});

test('what happens inside a game is not your life, but playing it is', async () => {
  const talk = () => ({ ...item('I still have to bring the miller forty sacks of grain', { source: 'mic', app: null }), during: 'Ember Vale, Ember Vale' });
  const parts = [{ hash: 'a', items: [talk(), item('Quest log', { app: 'Ember Vale' }), item('Ember Vale guide', { app: 'Chrome' }), { ...talk(), during: 'Ember Vale Wiki, page' }] }];
  markGames(parts, ['Ember Vale']);
  assert.deepEqual(parts[0].items.map((i) => i.game), ['Ember Vale', 'Ember Vale', undefined, undefined]);
  const asked: string[] = [];
  const read = async (it: any, note: string, where: string, mended?: string) => {
    asked.length = 0;
    reply = (system) => {
      if (system === '' || kind(system) === 'extract') return said(note, 'bring the miller forty sacks of grain');
      if (kind(system) === 'mend') return mended ? { notes: [{ record: 1, quote: 'bring the miller forty sacks of grain', note: mended, group: 'life' }] } : { notes: [] };
      if (kind(system) === 'check') return { why: '', ok: true };
      if (system.includes('video game')) { asked.push('game'); return { why: '', where }; }
      return { why: '', writer: 'person', speaker: 'other', reader: 'you' };
    };
    const dropped: any[] = [];
    const kept = await readPart(await model(), { items: [it] } as any, dropped);
    reply = honest;
    return { kept: kept.map((d) => d.text), why: dropped.map((d) => d.why).join(' '), asked: asked.length };
  };
  const inside = await read(parts[0].items[0], 'Planned to bring the miller forty sacks of grain.', 'game');
  assert.deepEqual(inside.kept, []);
  assert.match(inside.why, /inside the game Ember Vale/);
  assert.equal((await read(parts[0].items[0], 'Planned to bring the miller forty sacks of grain.', 'real')).kept.length, 1);
  assert.equal((await read(parts[0].items[3], 'Planned to bring the miller forty sacks of grain.', 'game')).asked, 0, 'only asked when a game was open');
  assert.deepEqual((await read(parts[0].items[0], 'Planned to bring the miller forty sacks of grain.', 'game', 'Played Ember Vale and gathered grain for the miller.')).kept, ['Played Ember Vale and gathered grain for the miller.']);
});

test('a refused model waits before it is asked again, and a new key does not have to', async () => {
  for (const code of ['cloud', 'no-key'] as const) {
    let [asked, key] = [0, 'old'];
    const { w, ledger, o, c } = writer({ remote: async () => { asked++; throw new NotReady(code, 'no'); }, key: () => key, open: async () => { throw new Error('not this one'); } });
    c.notes.model = 'openrouter/some/model';
    await ingest(ledger, c, o.now);
    for (let i = 0; i < 20; i++) { await w.look(); w.tick(); await done(w); o.now += MIN; }
    assert.equal(asked, 1, code);
    key = 'new';
    await w.look(); w.tick(); await done(w);
    assert.equal(asked, code === 'no-key' ? 2 : 1);
    ledger.close();
  }
});

test('a spoken order to keep off the work is one you gave an agent', () => {
  assert.equal(agentOrder("Don't edit the checkout code until I say so."), true);
  assert.equal(agentOrder('Leave the settings folder alone.'), true);
  assert.equal(agentOrder('You must not push to the main branch.'), true);
  // Orders about your life can come from a teacher, a parent or a landlord.
  assert.equal(agentOrder("Don't touch the thermostat."), false);
  assert.equal(agentOrder('Leave the spare key alone.'), false);
  assert.equal(agentOrder('You must hand in the file by Friday.'), false);
});
