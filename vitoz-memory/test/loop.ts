// One round of the tuning loop: every made up test for one model, one table, and a running total of what it cost.
// Usage: node --no-warnings test/loop.ts [model] [--rounds=1] [--only=media,day 1] [--budget=5] [--held-out] [--save=answers.json] [--replay=answers.json] [--note="what I changed"]
// Only made up things are sent. Results go to the temp folder, never into the repo.
// --save writes every answer down, and --replay scores them again for free. Both hold made up things only.
// --held-out runs only the days kept out of tuning. Run it once, at the very end, and never tune on it.
import { DEFAULT_MODEL } from '../src/config.ts';
import { NotReady, openModel, place, wake } from '../src/ollama.ts';
import { isRemote, openRemote } from '../src/openrouter.ts';
import { HELD_OUT_DAYS } from './held-out-day.ts';
import { recording, replaying } from './replay.ts';
import { type Day, NAMED, passes, readPast, row, savePast, type Score, scoreDay, scoreMedia } from './score.ts';

const args = process.argv.slice(2);
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const name = args.find((a) => !a.startsWith('-')) ?? DEFAULT_MODEL;
const rounds = Math.max(1, Number(opt('rounds')) || 1);
const budget = Number(opt('budget')) || 5;
const only = opt('only')?.split(',').map((s) => s.trim());
const heldOut = args.includes('--held-out');
const [save, replay] = [opt('save'), opt('replay')];
if (heldOut && save) { console.log('The held out day is never written down.'); process.exit(2); }
const past = readPast();

const remote = isRemote(name);
if (remote && !replay && past.spent >= budget) { console.log(`Stopped. ${past.spent.toFixed(2)} dollars are spent already, and the limit is ${budget}.`); process.exit(2); }
const signal = new AbortController().signal;
const close = remote || replay ? async () => {} : await wake();
let good = true;
try {
  const real = replay ? replaying(replay) : remote ? await openRemote(name, signal, undefined, budget - past.spent) : await openModel(name, await place(), signal);
  const tape = save ? recording(real) : null;
  const model = tape?.model ?? real;
  const started = past.spent;
  const days: { name: string; day: Day }[] = heldOut ? HELD_OUT_DAYS : NAMED;
  const cost = () => ('cost' in model ? model.cost() : 0);
  for (let r = 1; r <= rounds; r++) {
    const before = cost();
    const scores: Score[] = [];
    try {
      if (!heldOut && (!only || only.includes('media'))) scores.push(await scoreMedia(model));
      for (const d of days) if (!only || only.includes(d.name)) scores.push(await scoreDay(model, d.name, d.day, remote ? 6 : 1));
    } catch (e) {
      if (!(e instanceof NotReady)) throw e;
      console.log(e.message);
      good = false;
    }
    for (const s of scores) {
      console.log(`\n${s.name.toUpperCase()}\n${s.lines.join('\n')}`);
      if (s.missing.length) console.log(`missing: ${s.missing.join(', ')}`);
    }
    tape?.save(save!);
    if (replay) console.log(`\nquestions with no answer in the file: ${(real as any).missed}`);
    past.spent = started + cost();
    past.rounds.push({ at: new Date().toISOString(), model: name, note: opt('note') ?? '', cost: cost() - before, scores: scores.map(({ lines, ...s }) => s) });
    if (!replay) savePast(past);
    good &&= scores.length > 0 && scores.every(passes);
    const sum = (k: 'right' | 'picked' | 'wrong' | 'found' | 'facts') => scores.reduce((n, s) => n + s[k], 0);
    console.log(`\nROUND ${past.rounds.length}, ${name}${opt('note') ? `, ${opt('note')}` : ''}\n${scores.map(row).join('\n')}\nall together: ${sum('right')}/${sum('picked')} right, ${sum('wrong')} made up, ${sum('found')}/${sum('facts')} found`);
    if (!good && cost() + started >= budget) break;
  }
  if ('served' in model) console.log(`\nAnswered by ${[...model.served].map(([k, n]) => `${k} (${n})`).join(', ')}\nThis run ${(cost() * 100).toFixed(1)} cents, all runs ${past.spent.toFixed(2)} of ${budget} dollars`);
  await model.release();
  console.log('\nEARLIER ROUNDS');
  for (const [i, r] of past.rounds.entries()) console.log(`${i + 1}. ${r.model}${r.note ? `, ${r.note}` : ''}: ${r.scores.reduce((n, s) => n + s.right, 0)}/${r.scores.reduce((n, s) => n + s.picked, 0)} right, ${r.scores.reduce((n, s) => n + s.wrong, 0)} made up, ${r.scores.reduce((n, s) => n + s.found, 0)}/${r.scores.reduce((n, s) => n + s.facts, 0)} found, ${(r.cost * 100).toFixed(1)} cents`);
} finally {
  await close();
}
console.log(good ? 'PASS' : 'NOT YET. Read the lines marked look. They may be true and only missing from the answer key.');
process.exit(good ? 0 : 1);
