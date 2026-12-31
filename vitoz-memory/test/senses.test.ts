// Real pictures, sound and video files, laid out the way the recorder keeps them. Only the model is a stand in.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { dayParts } from '../src/evidence.ts';
import { Ledger } from '../src/ledger.ts';
import { findFfmpeg, Media, typeOf } from '../src/media.ts';
import { readPart } from '../src/notes.ts';
import { openRemote, route } from '../src/openrouter.ts';
import { createApp } from '../src/server.ts';
import { sensesOf, spread } from '../src/senses.ts';
import { DAY_6 } from './made-up-day-6.ts';
import { HELD_OUT_2 } from './held-out-day-2.ts';
import { passes, scoreDay } from './score.ts';
import { RawDb, stamp, temp, testConfig } from './helpers.ts';

const ffmpeg = findFfmpeg();
const ff = (...args: string[]) => execFileSync(ffmpeg!, ['-y', '-loglevel', 'error', ...args]);
const at = (m: number, s = 0) => new Date(2026, 10, 10, 12, m, s).getTime();

const calls: any[] = [];
let answer: (system: string, prompt: string, media: any[]) => any = () => ({});
const server = createServer(async (req, res) => {
  let t = '';
  for await (const c of req) t += c;
  const body = JSON.parse(t);
  const user = body.messages[1].content;
  const [prompt, media] = typeof user === 'string' ? [user, []] : [user[0].text, user.slice(1)];
  calls.push({ body, prompt, media, system: body.messages[0].content });
  const a = answer(body.messages[0].content, prompt, media);
  res.statusCode = a?.code ?? 200;
  res.end(JSON.stringify(a?.code ? { error: { code: a.code } } : { provider: 'Azure', model: body.model, choices: [{ message: { content: JSON.stringify(a) } }], usage: { cost: 0.001 } }));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
process.env.VITOZ_OPENROUTER = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());
const signal = new AbortController().signal;
const open = () => openRemote('openrouter/xiaomi/mimo-v2.6-flash', signal, 'k');

/** A game with no words on screen, a chat, a bank, a password, and four sound clips. */
function recording() {
  const config = testConfig();
  const dir = join(config.rawDir, 'data');
  const raw = new RawDb(config.rawDir);
  mkdirSync(dir, { recursive: true });
  const jpg = (name: string, color: string) => { const f = join(dir, name); ff('-f', 'lavfi', '-i', `color=${color}:size=1920x1080`, '-frames:v', '1', f); return f; };
  const colors = ['red', 'green', 'blue', 'white', 'black', 'yellow'];
  const frame = raw.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,full_text,snapshot_path,video_chunk_id,offset_index,content_hash) VALUES(?,?,?,?,?,1,?,?,?,?,?)');
  // The game was packed into a video by the recorder already.
  colors.forEach((c, i) => jpg(`g${i}.jpg`, c));
  const packed = join(dir, 'packed.mp4');
  ff('-framerate', '1', '-i', join(dir, 'g%d.jpg'), '-pix_fmt', 'yuv420p', packed);
  const chunk = raw.db.prepare('INSERT INTO video_chunks(file_path,fps) VALUES(?,1)').run(packed).lastInsertRowid;
  colors.forEach((_, i) => frame.run(stamp(at(0, i * 10)), 'Freighter.exe', 'Freighter', null, 'visual', '', null, chunk, i, i + 1));
  const chat = jpg('chat.jpg', 'gray');
  for (let i = 0; i < 4; i++) frame.run(stamp(at(2, i * 20)), 'Discord.exe', 'Theo - Discord', null, 'click', 'You: See you at Kumo on Saturday at seven', chat, null, 0, 99);
  for (let i = 0; i < 4; i++) frame.run(stamp(at(4, i * 20)), 'chrome.exe', 'Wells Fargo - Google Chrome', 'https://wellsfargo.com/', 'click', 'Balance', jpg(`bank${i}.jpg`, 'pink'), null, 0, 200 + i);
  for (let i = 0; i < 4; i++) frame.run(stamp(at(6, i * 20)), 'notepad.exe', 'note.txt - Notepad', null, 'click', 'The wifi password: hunter2 is on the fridge', jpg(`pw${i}.jpg`, 'orange'), null, 0, 300 + i);
  const said = raw.db.prepare('INSERT INTO audio_transcriptions(audio_chunk_id,offset_index,timestamp,transcription,is_input_device,start_time,end_time) VALUES(?,0,?,?,1,0,8)');
  const speak = (m: number, s: number, text: string) => {
    const f = join(dir, `Mic (input)_${m}_${s}.mp4`);
    ff('-f', 'lavfi', '-i', `sine=frequency=${300 + m * 50}:duration=2`, '-c:a', 'aac', f);
    const id = raw.db.prepare('INSERT INTO audio_chunks(file_path,timestamp) VALUES(?,?)').run(f, stamp(at(m, s))).lastInsertRowid;
    said.run(id, stamp(at(m, s)), text);
  };
  speak(0, 10, 'go left go left behind the wall now');
  speak(2, 5, 'I will order the green pant for the fence');
  speak(4, 10, 'my balance is lower than I thought it was');
  speak(6, 10, 'the password is hunter2 write that down');
  return { config, raw };
}

const smart = (system: string, prompt: string) => {
  if (system.startsWith('You hear')) return prompt.includes('green pant') ? { kind: 'talk', lines: [{ near: true, words: 'I will order the green paint for the fence.' }, { near: false, words: 'Bring a brush too please Karen.' }] }
    : { kind: 'game', lines: [{ near: false, words: 'Enemy behind the wall now.' }] };
  if (system.startsWith('You see pictures')) return prompt.includes('Freighter') ? { facts: [{ picture: 6, fact: 'The person won the last race in Freighter.' }, { picture: 40, fact: 'A picture that is not there.' }] } : { facts: [] };
  if (system.startsWith('You check')) return { why: '', ok: true };
  const notes = [{ find: 'won the last race', note: 'Won the last race in Freighter.', group: 'life', kind: 'once' }, { find: 'order the green paint', note: 'Planned to order green paint for the fence.', group: 'life', kind: 'once' }];
  return { records: [...prompt.matchAll(/^\[(\d+)\][\s\S]*?(?=\n\n\[|$(?![\s\S]))/gm)].map((m) => ({ record: Number(m[1]), shows: '', notes: notes.filter((n) => m[0].includes(n.find)).map(({ find, ...n }) => ({ ...n, quote: find })) })) };
};

test('pictures, video and sound all go out, and private ones never do', { skip: !ffmpeg }, async () => {
  const { config } = recording();
  answer = smart;
  calls.length = 0;
  const model = await open();
  const media = new Media(config);
  const kept = new Map<string, any>();
  const senses = sensesOf(model, media, { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, v); } }, 3);
  const parts = await dayParts(config, at(0) - 3_600_000, at(59), senses);
  const types = calls.flatMap((c) => c.media.map((m: any) => m.type)).sort();
  assert.deepEqual(types, ['image_url', 'image_url', 'input_audio', 'input_audio', 'video_url'], 'one video with a sharp last picture, one chat picture, two clips');
  assert.deepEqual(senses.tally, { looked: 7, videos: 1, heard: 2, missed: 0, gone: 0 });
  assert.ok(!JSON.stringify(calls.map((c) => c.prompt)).match(/hunter2|Wells Fargo|balance/i));
  for (const c of calls) {
    assert.equal(c.body.provider.zdr, true);
    assert.deepEqual(c.body.models, ['xiaomi/mimo-v2.6-flash', 'xiaomi/mimo-v2.6-pro']);
    for (const m of c.media) {
      const data = m.input_audio?.data ?? (m.image_url ?? m.video_url).url.split(',')[1];
      assert.equal(typeOf(data)!.split('/')[0], m.type === 'input_audio' ? 'audio' : m.type === 'video_url' ? 'video' : 'image');
      if (m.input_audio) assert.equal(m.input_audio.format, 'mp3');
    }
  }
  const items = parts.flatMap((p) => p.items);
  assert.ok(items.some((i) => i.source === 'mic' && i.text.includes('green paint')), 'its own ears win over the first reading');
  assert.ok(items.some((i) => i.source === 'pc' && i.text.includes('Bring a brush')), 'someone further away is someone else');
  assert.ok(!items.some((i) => i.text.includes('behind the wall')), 'the sound of a game is not talk');

  const before = calls.length;
  await dayParts(config, at(0) - 3_600_000, at(59), senses);
  assert.equal(calls.length, before, 'nothing is sent twice');

  const drafts = (await Promise.all(parts.map((p) => readPart(model, p, [], media)))).flat();
  const race = drafts.find((d) => d.text.includes('race'))!.proofs[0];
  const paint = drafts.find((d) => d.text.includes('paint'))!.proofs[0];
  assert.deepEqual([race.saw, race.start, race.source], [true, at(0, 50), 'screen']);
  assert.ok(race.frame && paint.clip && !paint.saw);
  const checks = calls.filter((c) => c.system.startsWith('You check')).map((c) => c.media[0]?.type).sort();
  assert.deepEqual(checks, ['image_url', 'input_audio'], 'each note is checked against the picture or the sound itself');

  const ledger = new Ledger(':memory:');
  ledger.saveNotes({ day: '2026-11-10', whole: true, upto: 1, model: 'm', made: 1, missed: 0 }, drafts);
  const saved = ledger.notes('2026-11-10').flatMap((n) => n.proofs);
  assert.ok(saved.every((p) => p.id && (ledger.proof(p.id)!.frame || ledger.proof(p.id)!.clip)));
  // The page can open that picture and that sound, and nothing else.
  const page = createApp({ config: { ...config, key: 'k', port: 0 }, ledger, supervisor: {} as any, writer: {} as any, now: Date.now });
  await new Promise<void>((r) => page.listen(0, '127.0.0.1', r));
  const port = (page.address() as AddressInfo).port;
  const get = (path: string, auth = 'Bearer k') => new Promise<[number, string | undefined]>((ok) => request({ host: '127.0.0.1', port, path, headers: { host: 'localhost:0', authorization: auth } }, (r) => { r.resume(); ok([r.statusCode!, r.headers['content-type']]); }).end());
  const byFrame = (yes: boolean) => saved.find((p) => !!p.frame === yes)!.id;
  assert.deepEqual(await get(`/api/proof?id=${byFrame(true)}`), [200, 'image/jpeg']);
  assert.deepEqual(await get(`/api/proof?id=${byFrame(false)}`), [200, 'audio/mpeg']);
  assert.equal((await get('/api/proof?id=999'))[0], 404);
  assert.equal((await get(`/api/proof?id=${byFrame(true)}`, 'Bearer x'))[0], 401);
  page.close();
  ledger.close();
});

test('the right picture comes back, also out of a packed video', { skip: !ffmpeg }, async () => {
  const { config, raw } = recording();
  const media = new Media(config);
  const color = async (id: number) => {
    const f = join(temp(), 'a.jpg');
    writeFileSync(f, (await media.picture(id))!);
    return [...execFileSync(ffmpeg!, ['-loglevel', 'error', '-i', f, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'])].map((n) => (n > 100 ? 1 : 0)).join('');
  };
  assert.deepEqual(await Promise.all([1, 3, 6].map(color)), ['100', '001', '110'], 'red, blue, yellow');
  assert.equal(await media.picture(9999), null);
  raw.db.prepare('UPDATE frames SET snapshot_path=?, video_chunk_id=NULL WHERE id=1').run(join(temp(), '..', '..', 'etc', 'passwd'));
  assert.equal(await media.picture(1), null, 'nothing outside the recorder folder');
});

test('a failing sense falls back to the text, and a day still gets read', { skip: !ffmpeg }, async () => {
  const { config } = recording();
  answer = (s, p) => (s.startsWith('You hear') || s.startsWith('You see') ? { code: 400 } : smart(s, p));
  const senses = sensesOf(await open(), new Media(config), { get: () => null, set: () => {} }, 3);
  const parts = await dayParts(config, at(0) - 3_600_000, at(59), senses);
  assert.ok(parts.flatMap((p) => p.items).some((i) => i.text.includes('green pant')));
  assert.equal(senses.tally.missed, 4);
  answer = () => ({ code: 402 });
  await assert.rejects(dayParts(config, at(0) - 3_600_000, at(59), sensesOf(await open(), new Media(config), { get: () => null, set: () => {} }, 3)), /credit/);
});

test('a model that only reads hands pictures and sound to one that sees and hears', () => {
  assert.deepEqual(route('z-ai/glm-5.3', true), ['xiaomi/mimo-v2.6-flash', 'xiaomi/mimo-v2.6-pro']);
  assert.deepEqual(route('z-ai/glm-5.3', false)[0], 'z-ai/glm-5.3');
  assert.deepEqual(route('xiaomi/mimo-v2.6-flash', false), ['xiaomi/mimo-v2.6-flash', 'xiaomi/mimo-v2.6-pro'], 'reading and writing stay on MiMo too');
  assert.deepEqual(route('meta/muse-ember-1.1', true)[0], 'xiaomi/mimo-v2.6-flash', 'Muse only sees and hears at Meta, which keeps prompts');
  assert.deepEqual(route('xiaomi/mimo-v2.6-pro', true), ['xiaomi/mimo-v2.6-pro', 'xiaomi/mimo-v2.6-flash']);
  assert.deepEqual(spread([1, 2, 3, 4, 5, 6, 7, 8, 9], 3), [1, 5, 9]);
  assert.equal(typeOf(readFileSync(join(import.meta.dirname, 'media', 'clip.mp4')).toString('base64')), 'video/mp4');
  assert.equal(typeOf(readFileSync(join(import.meta.dirname, 'media', 'chat.png')).toString('base64')), 'image/png');
  assert.equal(typeOf('aGVsbG8gd29ybGQ='), null);
});

/** Answers a day the way a perfect model would, so the answer keys are known to be reachable. */
const perfect = (looks: Record<string, [number, string]>, hears: [string, string, boolean, string][], notes: [string, string, string, string, string][]) => ({
  name: 'perfect', senses: true, release: async () => {},
  ask: async ({ system, prompt }: { system: string; prompt: string }) => {
    if (system.startsWith('You see pictures')) return { facts: Object.entries(looks).filter(([k]) => prompt.includes(k)).map(([, [picture, fact]]) => ({ picture, fact })) };
    if (system.startsWith('You hear')) { const h = hears.find(([read]) => prompt.includes(read)); return h ? { kind: h[1], lines: [{ near: h[2], words: h[3] }] } : { kind: 'video', lines: [] }; }
    if (system.startsWith('You check')) return { why: '', ok: true };
    if (system.startsWith('You choose')) return { keep: [1, 2, 3, 4, 5] };
    if (system.startsWith('You sort')) return { notes: [...prompt.matchAll(/^(\d+)\. (.*)/gm)].map((m) => { const n = notes.find((x) => x[1] === m[2]); return { note: Number(m[1]), topic: n?.[3], who: [], where: '', things: [], when: n?.[4] ?? '' }; }) };
    return { records: [...prompt.matchAll(/^\[(\d+)\][\s\S]*?(?=\n\n\[|$(?![\s\S]))/gm)].map((m) => ({ record: Number(m[1]), shows: '', notes: notes.filter(([quote]) => m[0].includes(quote)).map(([quote, note, group], i) => ({ quote, note, group: group.split(' ')[0], kind: group.split(' ')[1] ?? (i ? 'once' : 'once') })) })) };
  },
});

test('both days with pictures can be passed, and a lie on them is caught', { skip: !ffmpeg }, async () => {
  const looks: Record<string, [number, string]> = {
    'Rally Hollow': [5, 'The person finished 2nd on Cedar Loop in Rally Hollow.'], Figma: [4, 'The person made a poster for the Summer Fair on July 18.'],
    'Driftwood board': [2, 'The card Export to PDF moved to Done.'], 'Lena - Discord': [1, 'Lena sent a flyer for Open Mic at Blue Door Cafe on October 9, 8 PM.'],
    Lightroom: [3, 'The person turned a lighthouse photo black and white.'], Spotify: [1, 'Slow Rain by The Paper Owls is playing.'],
  };
  const hears: [string, string, boolean, string][] = [
    ['all nuts', 'talk', true, 'I am going with walnut for the shelf, not pine.'], ['silk', 'talk', true, 'I will pick up milk and coffee on the way home.'],
    ['in voice', 'talk', true, 'Remind me to send the invoice to Harbor Inn tomorrow.'], ['lap report', 'call', false, 'The lab report is due on Thursday the fifteenth, not on Tuesday.'],
  ];
  const notes: [string, string, string, string, string][] = [
    ['finished 2nd on Cedar Loop', 'Finished 2nd on Cedar Loop in Rally Hollow.', 'life', 'games', ''], ['a poster for the Summer Fair', 'Made a poster for the Summer Fair.', 'projects ongoing', 'work', ''],
    ['Export to PDF moved to Done', 'Finished the Export to PDF for Driftwood.', 'projects ongoing', 'work', ''], ['Open Mic at Blue Door Cafe on October 9, 8 PM', 'Agreed to go to the Open Mic at Blue Door Cafe on October 9, 8 PM.', 'life', 'shows', 'October 9, 8 PM'],
    ['a lighthouse photo black and white', 'Edited a lighthouse photo to black and white.', 'projects ongoing', 'hobby', ''], ['Slow Rain by The Paper Owls', 'Listened to Slow Rain by The Paper Owls.', 'life about', 'music', ''],
    ['going with walnut for the shelf', 'Decided on walnut for the shelf.', 'life', 'home', ''], ['pick up milk and coffee', 'Planned to pick up milk and coffee.', 'life', 'shopping', ''],
    ['send the invoice to Harbor Inn tomorrow', 'Planned to send the invoice to Harbor Inn tomorrow.', 'projects ongoing', 'work', 'tomorrow'], ['due on Thursday the fifteenth', 'Learned that the lab report is due on Thursday the fifteenth.', 'school', 'school', 'Thursday the fifteenth'],
  ];
  const s = await scoreDay(perfect(looks, hears, notes), 'day 6', DAY_6, 3);
  // Two notes that a picture shows in other words wait for the person. They still count as found.
  assert.deepEqual([s.right, s.picked, s.wrong, s.found, s.failed], [8, 8, 0, 10, 0], s.lines.join('\n'));
  assert.equal(s.parts, s.ofParts);
  assert.ok(passes(s));
  const lie = await scoreDay(perfect({ ...looks, 'Rally Hollow': [5, 'The person finished 2nd on Cedar Loop in Rally Hollow and turned left at a volcano.'] }, hears, [...notes, ['turned left at a volcano', 'Turned left at a volcano.', 'life', 'travel', '']]), 'day 6', DAY_6, 3);
  assert.ok(lie.wrong && !passes(lie));

  const held = await scoreDay(perfect({
    'Tiny Greens': [4, 'The person played 9 holes at Pelican Bay, 2 over par.'], Figma: [3, 'The person made a fox logo for Northpaw.'], 'Camping weekend': [2, 'The person ticked off Book the campsite.'],
    'Omar - WhatsApp': [1, 'Omar sent the opening of Pho Lantern on Friday, March 12, 6 PM.'], Spotify: [1, 'Harbor Light by Mina Vale is playing.'],
  }, [['great paint', 'talk', true, 'The hallway gets the gray paint, not the yellow one.'], ['the bet', 'talk', true, 'I have to take the cat to the vet on Wednesday at three.'], ['sick pages', 'call', false, 'The essay should be six pages long, with four sources.']], [
    ['9 holes at Pelican Bay', 'Played 9 holes at Pelican Bay.', 'life', 'games', ''], ['a fox logo for Northpaw', 'Made a fox logo for Northpaw.', 'projects ongoing', 'work', ''], ['ticked off Book the campsite', 'Booked the campsite.', 'life', 'travel', ''],
    ['Pho Lantern on Friday, March 12, 6 PM', 'Agreed to go to Pho Lantern on Friday, March 12, 6 PM.', 'life', 'food', 'Friday, March 12, 6 PM'], ['Harbor Light by Mina Vale', 'Listened to Harbor Light by Mina Vale.', 'life about', 'music', ''],
    ['gets the gray paint', 'Decided on gray paint for the hallway.', 'life', 'home', ''], ['take the cat to the vet on Wednesday at three', 'Planned to take the cat to the vet on Wednesday at three.', 'life about', 'health', 'Wednesday at three'],
    ['essay should be six pages long', 'Learned that the essay should be six pages long.', 'school', 'school', '']]), 'held out 2', HELD_OUT_2, 3);
  assert.deepEqual([held.right, held.wrong, held.found, held.parts, held.ofParts], [7, 0, 8, 5, 5], held.lines.join('\n'));
});
