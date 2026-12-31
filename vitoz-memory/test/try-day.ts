// Shows what the AI pulls out of your own recordings, before anything is installed.
// Reads only. Nothing is saved in Vitoz Memory. With a model from Ollama, nothing leaves this PC.
// With an openrouter/ model, the text, pictures, sound and clips of the day go to OpenRouter, so it also needs --send-my-day.
// Usage: node test/try-day.ts 2026-12-26 [model] [--cpu] [--budget=5] [--save] [--replay=FILE]
// The budget is in dollars and counts everything spent so far, the tuning rounds too.
// Every note is held against what you said about earlier notes of that day: right, fixed or wrong.
// --save keeps the model's answers in the temp folder, and --replay=FILE tries new rules on them for free.
// The proof for each note goes into a file in the temp folder. Never put that file, or this output, in the repo.
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Config, DEFAULT_MODEL, defaults, homeDir } from '../src/config.ts';
import { dayParts, inParallel } from '../src/evidence.ts';
import { withGames } from '../src/habits.ts';
import { addParts } from '../src/parts.ts';
import { Media } from '../src/media.ts';
import { Ledger } from '../src/ledger.ts';
import { choose, type Draft, type Dropped, joined, KINDS, kindOf, readPart } from '../src/notes.ts';
import { NotReady, openModel, place, wake } from '../src/ollama.ts';
import { isRemote, openRemote } from '../src/openrouter.ts';
import { sensesOf } from '../src/senses.ts';
import { readPast, savePast } from './score.ts';
import { dayKey, dayRange } from '../src/time.ts';
import { type Known, rateAll, whereOf } from '../src/trust.ts';
import { mark, type Mine, myKey } from './my-key.ts';
import { recording, replaying } from './replay.ts';

const args = process.argv.slice(2);
const day = args.find((a) => /^\d{4}-\d\d-\d\d$/.test(a)) ?? dayKey(Date.now());
const name = args.find((a) => !a.startsWith('-') && a !== day) ?? DEFAULT_MODEL;
const saved = JSON.parse(readFileSync(join(homeDir(), 'config.json'), 'utf8').replace(/^\uFEFF/, '')) as Partial<Config>;
const config: Config = { ...defaults(), ...saved };
const [from, end] = dayRange(day);
const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
if (isRemote(name) && !args.includes('--send-my-day') && !args.some((a) => a.startsWith('--replay='))) { console.log('This would send the text, pictures, sound and clips of your day to OpenRouter. Add --send-my-day if you want that.'); process.exit(1); }
const signal = new AbortController().signal;
const budget = Number(args.find((a) => a.startsWith('--budget='))?.slice(9)) || 5;
const past = readPast();

const replay = args.find((a) => a.startsWith('--replay='))?.slice(9);
const remote = isRemote(name) && !replay;
let spent = () => 0;
const close = remote || replay ? async () => {} : await wake();
try {
  const where = remote || replay ? 'gpu' : args.includes('--cpu') ? 'cpu' : await place();
  const real = replay ? replaying(replay) : remote ? await openRemote(name, signal, undefined, budget - past.spent) : await openModel(name, where, signal);
  const tape = args.includes('--save') && !replay ? recording(real) : null;
  const model = tape?.model ?? real;
  if ('cost' in real) spent = real.cost as () => number;
  const media = new Media(config);
  const kept = new Map<string, any>();
  const senses = model.senses && media.ready ? sensesOf(model, media, { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, v); } }, 6) : undefined;
  if (model.senses && !senses) console.log('ffmpeg is missing, so only the text is read.');
  const parts = await dayParts(config, from, Math.min(end, Date.now()), senses);
  const items = parts.reduce((n, p) => n + p.items.length, 0);
  console.log(`${day}: ${items} records in ${parts.length} parts, ${name} ${remote ? 'on OpenRouter' : `on the ${where}`}`);
  if (senses) console.log(`Seen: ${senses.tally.looked} pictures and ${senses.tally.videos} clips. Heard: ${senses.tally.heard} sounds. Not possible: ${senses.tally.missed}.`);
  const began = Date.now();
  const { h, played } = await withGames(model, config, from, Math.min(end, Date.now()), parts);
  const drafts: Draft[] = [];
  const dropped: Dropped[] = [];
  let missed = 0;
  drafts.push(...(await inParallel(parts, remote ? 6 : 1, (p, i) => readPart(model, p, dropped, media)
    .catch((e) => { if (e instanceof NotReady) throw e; missed++; console.log(`part ${i + 1} failed: ${(e as Error).message}`); return [] as Draft[]; }))).flat());
  // The same rules as the app: notes from the last 60 days count as seen before, or as a clash.
  let [known, key]: [Known[], Mine] = [[], { yes: [], no: [] }];
  try {
    const ledger = new Ledger(join(homeDir(), 'vitoz.sqlite'), true);
    [known, key] = [ledger.known(day, 60), myKey(ledger, day)];
    ledger.close();
  } catch (e) { console.log(`Your earlier notes could not be read (${(e as Error).message}), so nothing counts as seen before.`); }
  const rated = rateAll(joined(drafts), kindOf, { notes: known });
  const notes = await addParts(model, await choose(model, rated.filter((d) => whereOf(d.trust!.score) === 'in')));
  if (tape) { const f = join(tmpdir(), `vitoz-answers-${day}.json`); tape.save(f); console.log(`Answers are in ${f}. They hold your day, so keep them on this PC.`); }
  await model.release();
  if ('cost' in real) console.log(`Cost: ${(spent() * 100).toFixed(2)} cents. Answered by ${[...(real as any).served].map(([k, n]) => `${k} (${n})`).join(', ')}`);

  const NAMES = { once: 'ONE-OFF', ongoing: 'ONGOING', about: 'ABOUT YOU' };
  const lines = (list: Draft[], proof: boolean) => KINDS.flatMap((g) => {
    const mine = list.filter((n) => kindOf(n) === g);
    return mine.length ? ['', NAMES[g], ...mine.flatMap((n) => [
      `- ${n.trust ? `${n.trust.score.toFixed(2)} ` : ''}${n.text}  (${n.group}, ${n.proofs[0] ? [clock(n.proofs[0].start), n.proofs[0].source === 'screen' ? n.proofs[0].app : n.proofs[0].source].join(', ') : 'no time'})`,
      ...(n.parts ? [`    ${[n.parts.topic, n.parts.stand, n.parts.who.join(' and '), n.parts.where, n.parts.things.join(' and '), n.parts.when && `${n.parts.when} = ${n.parts.date ?? 'no date'}`].filter(Boolean).join(', ')}`] : []),
      ...(proof ? n.proofs.map((p) => `    proof, ${p.source} ${p.app ?? ''} ${p.site ?? ''}: ${p.quote}`) : []),
    ])] : [];
  });
  const spare = rated.filter((d) => !notes.some((n) => n.text === d.text));
  console.log(['', 'PICKED', ...lines(notes, false), '', `PROVEN, NOT PICKED: ${spare.length}`, ...lines(spare, false)].join('\n'));
  const marked = mark(notes, key);
  if (key.yes.length + key.no.length) console.log(`\nAGAINST YOUR WORD: ${marked.right.length} right, ${marked.wrong.length} wrong, ${marked.open.length} you never said anything about, ${marked.missing.length} of your ${key.yes.length} missing${marked.wrong.map((n) => `\n- wrong: ${n.text}`).join('')}${marked.missing.map((t) => `\n- missing: ${t}`).join('')}`);
  else console.log('\nYou have not marked any note of this day, so there is no answer key for it.');
  if (h) {
    const span = (ms: number) => ms < 60 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`;
    const busy = (hours: number[]) => hours.map((n, i) => ({ n, i })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 4).map((x) => `${x.i % 12 || 12} ${x.i < 12 ? 'AM' : 'PM'}`).join(', ') || 'none';
    console.log(['', 'COUNTED, NOT WRITTEN BY THE AI', '', `Music: ${h.plays.length} songs seen`, ...h.plays.slice(0, 80).map((p) => `- ${clock(p.start)} to ${clock(p.end)}, ${p.song}  (${p.where})`),
      '', 'Games', ...played.map((g) => `- ${g.name}, ${span(g.ms)}, first at ${clock(g.from)}, last at ${clock(g.to)}`),
      '', `Talking: ${h.talk.words} words near the mic, ${h.talk.pace} a minute, most at ${busy(h.talk.hours)}`, `Said often: ${h.talk.phrases.map((p) => `${p.text} (${p.count})`).join(', ') || 'nothing yet'}`,
      '', `Typing: ${h.typing.count} bursts seen, most at ${busy(h.typing.hours)}, in ${h.typing.apps.map((a) => `${a.name} (${a.count})`).join(', ') || 'no app'}`,
      '', `Time in apps: ${h.apps.slice(0, 15).map((a) => `${a.name} ${span(a.ms)}`).join(', ')}`].join('\n'));
  }
  const file = join(tmpdir(), `vitoz-try-${day}.txt`);
  writeFileSync(file, [`${day}, made by ${name}`, 'PICKED', ...lines(notes, true), '', 'PROVEN, NOT PICKED', ...lines(spare, true), '', 'THROWN OUT', ...dropped.map((d) => `- ${d.note}  (${d.why})`)].join('\n'), { mode: 0o600 });
  console.log(`\n${notes.length} picked, ${spare.length} proven but not picked, ${dropped.length} thrown out, ${missed} parts missed, ${Math.round((Date.now() - began) / 1000)} s`);
  console.log(`Proof is in ${file}`);
} finally {
  if (spent()) { past.spent += spent(); savePast(past); console.log(`All runs together: ${past.spent.toFixed(2)} of ${budget} dollars`); }
  await close();
}
