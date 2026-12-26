// Scores a real local model on made up pictures, sound, video and files. Usage: node test/try-media.ts [model] [--cpu] [--download]
import { judge, load, THINGS } from './made-up-media.ts';
import { temp } from './helpers.ts';
import { abilities, cardUse, openModel, place, pull, wake } from '../src/ollama.ts';
import { sense } from '../src/senses.ts';
import { DEFAULT_MODEL } from '../src/config.ts';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('-')) ?? DEFAULT_MODEL;
const signal = new AbortController().signal;

const close = await wake();
let ok = false;
try {
  if (args.includes('--download')) await pull(name, (x) => process.stdout.write(`\rDownloading ${name} ${Math.floor(x * 100)}% `), signal).then(() => console.log());
  const before = await cardUse();
  const where = args.includes('--cpu') ? 'cpu' : await place();
  const model = await openModel(name, where, signal);
  console.log(`${name} says it takes: ${(await abilities(name)).join(', ') || 'unknown'}\n`);
  const dir = temp();
  let [good, found, of, wrong, skipped] = [0, 0, 0, 0, 0];
  const began = Date.now();
  for (const t of THINGS) {
    const input = load(t, dir);
    if (!input) { skipped++; console.log(`not run  ${t.type.padEnd(8)} ${t.id}  (ffmpeg is missing)\n`); continue; }
    const at = Date.now();
    let answer: any;
    // A crash on one input is a result too, so the others still run.
    try { answer = await sense(model, input); } catch (e: any) { answer = { heard: '', facts: [], failed: e.message }; }
    const facts = (Array.isArray(answer.facts) ? answer.facts : []).map(String);
    const m = judge(t, facts, String(answer.heard ?? ''));
    const right = !answer.failed && !m.wrong && m.found === m.of;
    good += Number(right); found += m.found; of += m.of; wrong += Number(!!m.wrong);
    console.log(`${right ? 'right  ' : m.wrong ? 'WRONG  ' : 'missed '}  ${t.type.padEnd(8)} ${t.id}: ${m.found} of ${m.of} facts, ${((Date.now() - at) / 1000).toFixed(1)} s${m.wrong ? `  (${m.wrong})` : ''}${answer.failed ? `  (${answer.failed})` : ''}`);
    if (answer.heard) console.log(`         heard: ${answer.heard}`);
    for (const f of facts) console.log(`         ${f}`);
    console.log();
  }
  const during = await cardUse();
  await model.release();
  ok = good >= 9 && !wrong && !skipped;
  console.log(`${name} on the ${where}: ${good} of ${THINGS.length} right, ${wrong} wrong, ${found} of ${of} facts found, ${Math.round((Date.now() - began) / 1000)} s`);
  await close();
  const after = await cardUse();
  if (before && during && after) console.log(`Graphics card: ${before} MB before, ${during} MB with the model, ${after} MB after${after - before > 600 ? '. SOMETHING STAYED BEHIND' : ''}`);
} finally {
  await close();
}
console.log(ok ? 'PASS' : 'NOT YET. Read each answer too. The answer key only knows the words it looks for.');
process.exit(ok ? 0 : 1);
