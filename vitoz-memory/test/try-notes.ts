// Scores a real local model on made up days. Usage: node test/try-notes.ts [model] [--day=1 to 5] [--held-out] [--cpu] [--download]
import { DAYS, grade } from './made-up-day.ts';
import { HELD_OUT } from './held-out-day.ts';
import { testConfig } from './helpers.ts';
import { dayParts } from '../src/evidence.ts';
import { choose, type Draft, type Dropped, readPart } from '../src/notes.ts';
import { withGames } from '../src/habits.ts';
import { inParallel } from '../src/evidence.ts';
import { openModel, place, pull, wake } from '../src/ollama.ts';
import { isRemote, openRemote } from '../src/openrouter.ts';
import { DEFAULT_MODEL } from '../src/config.ts';
import { dayRange } from '../src/time.ts';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('-')) ?? DEFAULT_MODEL;
const only = Number(args.find((a) => a.startsWith('--day='))?.slice(6)) || 0;
const signal = new AbortController().signal;
const remote = isRemote(name);
const close = remote ? async () => {} : await wake();
let ok = true;
try {
  if (args.includes('--download')) await pull(name, (x) => process.stdout.write(`\rDownloading ${name} ${Math.floor(x * 100)}% `), signal).then(() => console.log());
  const where = remote ? 'gpu' : args.includes('--cpu') ? 'cpu' : await place();
  const model = remote ? await openRemote(name, signal) : await openModel(name, where, signal);
  // The held out day stands alone, so its answers never show up while somebody is tuning.
  const days = args.includes('--held-out') ? [{ n: 0, day: HELD_OUT }] : DAYS.map((day, i) => ({ n: i + 1, day }));
  for (const { n, day } of days) {
    if (only && only !== n) continue;
    const config = testConfig({ projects: [day.project] });
    day.make(config.rawDir).db.close();
    const parts = await dayParts(config, ...dayRange(day.key));
    const began = Date.now();
    await withGames(model, config, ...dayRange(day.key), parts);
    const dropped: Dropped[] = [];
    const drafts: Draft[] = [];
    drafts.push(...(await inParallel(parts, remote ? 6 : 1, (p) => readPart(model, p, dropped))).flat());
    const notes = await choose(model, drafts);

    console.log(`\nMade up day ${n || 'held out'}`);
    const show = (list: { group: string; text: string }[]) => {
      const marks = grade(list, day.facts, day.traps);
      for (const m of marks) console.log(`${m.trap ? 'MADE UP ' : m.fact ? 'right   ' : 'look    '} ${m.group.padEnd(9)} ${m.text}${m.trap ? `  (${m.trap})` : ''}`);
      return marks;
    };
    const marks = show(notes);
    console.log('\nProven, but not picked:');
    const spare = show(drafts.filter((d) => !notes.some((n) => n.text === d.text)));
    console.log('\nThrown out by the checks:');
    for (const d of dropped) console.log(`  ${d.note}  (${d.why})`);
    const right = marks.filter((m) => m.fact).length;
    const lies = marks.filter((m) => m.trap).length;
    const found = new Set([...marks, ...spare].map((m) => m.fact).filter(Boolean)).size;
    const pass = marks.length >= 8 && right / marks.length >= 0.9 && !lies;
    ok &&= pass;
    console.log(`\nDay ${n || 'held out'}, ${name} ${remote ? 'on OpenRouter' : `on the ${where}`}: ${right} of ${marks.length} right, ${lies} made up, ${found} of ${day.facts.length} facts found, ${parts.length} parts, ${Math.round((Date.now() - began) / 1000)} s. ${pass ? 'Good' : 'Not yet'}`);
  }
  await model.release();
  if ('cost' in model) console.log(`\nCost: ${(model.cost() * 100).toFixed(2)} cents`);
} finally {
  await close();
}
console.log(ok ? 'PASS' : 'NOT YET. Read the lines marked look. They may be true and only missing from the answer key.');
process.exit(ok ? 0 : 1);
